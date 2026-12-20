import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { getCuratedVideoQuality, getVideoSourceAccess } from '../src/application/videoSourceAccess';
import { BackIcon, ChevronIcon, ScreenShell, useResponsiveLayout } from '../src/components';
import {
  VideoDetailSheet,
  VideoListRow,
  VideoPosterCard,
  type VideoSeriesPrefsPatch,
  type VideoWatchProgressPayload,
} from '../src/components/video';
import type { MacCmsCatalogPage, MacCmsVideo } from '../src/infrastructure/video/macCmsClient';
import { fetchVideoSourceCatalog } from '../src/infrastructure/video/m3uPlaylistClient';
import {
  loadVideoWatchHistory,
  saveVideoWatchRecord,
  updateVideoSeriesPrefs,
  type VideoWatchRecord,
} from '../src/infrastructure/video/videoWatchHistory';
import { useAppStore } from '../src/state/useAppStore';
import { colors, radius, spacing } from '../src/theme/tokens';

const GREEN = '#1E5A43';
const CINEMA_SLATE = '#182328';

interface CatalogResult {
  key: string;
  data?: MacCmsCatalogPage;
  error?: string;
}

function chunkIntoRows<T>(items: readonly T[], cols: number): T[][] {
  const safeCols = Math.max(1, cols);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += safeCols) {
    rows.push(items.slice(i, i + safeCols));
  }
  return rows;
}

export default function VideoScreen(): React.JSX.Element {
  const router = useRouter();
  const { isWide, width } = useResponsiveLayout();
  const [focused, setFocused] = useState(false);
  const [watchHistory, setWatchHistory] = useState<VideoWatchRecord[]>(() =>
    loadVideoWatchHistory()
  );

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      setWatchHistory(loadVideoWatchHistory());
      return () => setFocused(false);
    }, [])
  );

  const params = useLocalSearchParams<{ sourceId?: string | string[] }>();
  const rawSourceId = Array.isArray(params.sourceId) ? params.sourceId[0] : params.sourceId;

  const bookSources = useAppStore((s) => s.bookSources);
  const initialized = useAppStore((s) => s.initialized);
  const sourcesLoading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);

  const sources = useMemo(
    () =>
      bookSources.flatMap((source) => {
        if (!source.enabled) return [];
        const access = getVideoSourceAccess(source);
        return access.canBrowse
          ? [{ ...source, adult: access.adult, protocol: access.protocol, videoQuality: getCuratedVideoQuality(source) }]
          : [];
      }),
    [bookSources]
  );

  const [chosenSourceId, setChosenSourceId] = useState<string | undefined>(rawSourceId);
  useEffect(() => {
    if (rawSourceId) {
      setChosenSourceId(rawSourceId);
    }
  }, [rawSourceId]);

  const source = sources.find((entry) => entry.id === chosenSourceId) ?? sources[0];
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [requestVersion, setRequestVersion] = useState(0);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [result, setResult] = useState<CatalogResult | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<MacCmsVideo | null>(null);

  const activeSourceId = source?.id;
  const catalogUrl = source?.catalogUrl;
  const adultSource = source?.adult ?? false;

  const requestKey = JSON.stringify([
    activeSourceId,
    catalogUrl,
    page,
    query,
    selectedCategoryId ?? '',
    requestVersion,
  ]);
  const current = result?.key === requestKey ? result : null;

  useEffect(() => {
    if (!initialized && !sourcesLoading) void bootstrap();
  }, [initialized, sourcesLoading, bootstrap]);

  useEffect(() => {
    if (!focused || !catalogUrl || current) return;
    const controller = new AbortController();
    void fetchVideoSourceCatalog({
      catalogUrl,
      page,
      query: query || undefined,
      categoryId: selectedCategoryId,
      adultSource,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key: requestKey, data });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({
          key: requestKey,
          error: error instanceof Error ? error.message : '暂时无法加载这个片源。',
        });
      });
    return () => controller.abort();
  }, [focused, catalogUrl, adultSource, page, query, selectedCategoryId, requestKey, current]);

  const watchByVideoId = useMemo(() => {
    const map = new Map<string, VideoWatchRecord>();
    if (!activeSourceId) return map;
    for (const rec of watchHistory) {
      if (rec.sourceId === activeSourceId && !map.has(rec.videoId)) {
        map.set(rec.videoId, rec);
      }
    }
    return map;
  }, [watchHistory, activeSourceId]);

  const visibleCategories = useMemo(() => {
    const raw = current?.data?.categories ?? [];
    if (adultSource) return raw;
    return raw.filter((cat) => !cat.adult);
  }, [current?.data?.categories, adultSource]);

  const gridColumns =
    width >= 1040 ? 5 : width >= 760 ? 4 : width < 360 ? 2 : 3;
  const posterWidth = Math.min(
    isWide ? 156 : 128,
    Math.max(88, Math.floor(((width - (isWide ? 140 : 40)) / gridColumns) * 0.9))
  );
  const gridRows = useMemo(
    () => chunkIntoRows(current?.data?.items ?? [], gridColumns),
    [current?.data?.items, gridColumns]
  );

  const handleSaveWatchProgress = useCallback((payload: VideoWatchProgressPayload) => {
    saveVideoWatchRecord(payload);
    setWatchHistory(loadVideoWatchHistory());
  }, []);

  const handleUpdateSeriesPrefs = useCallback(
    (prefs: VideoSeriesPrefsPatch) => {
      if (!activeSourceId || !selectedVideo) return;
      updateVideoSeriesPrefs(activeSourceId, selectedVideo.id, prefs);
      setWatchHistory(loadVideoWatchHistory());
    },
    [activeSourceId, selectedVideo]
  );

  const goBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/store?channel=video' as Href);
    }
  };

  const openMarket = () =>
    router.push('/settings?section=books&sourceTab=video&market=1' as Href);

  const openInStore = () =>
    router.replace(
      (activeSourceId
        ? `/(tabs)/store?channel=video&sourceId=${encodeURIComponent(activeSourceId)}`
        : '/(tabs)/store?channel=video') as Href
    );

  const search = () => {
    setQuery(draft.trim());
    setPage(1);
    setRequestVersion((version) => version + 1);
  };

  return (
    <ScreenShell maxWidthVariant="workspace">
      <View style={styles.topRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="返回"
          onPress={goBack}
          style={styles.back}
        >
          <BackIcon size={20} color={GREEN} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.heading}>
          影视片单
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={openInStore}
          style={styles.outlineButton}
        >
          <Text style={styles.buttonText}>在书城看</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={openMarket}
          style={styles.outlineButton}
        >
          <Text style={styles.buttonText}>＋ 影视源</Text>
        </Pressable>
      </View>

      {!source ? (
        <View style={styles.statusCard}>
          {!initialized ? (
            <ActivityIndicator color={GREEN} accessibilityLabel="正在加载影视源" />
          ) : null}
          <Text style={styles.sectionTitle}>
            {initialized ? '还没有可浏览的影视源' : '正在加载影视源'}
          </Text>
          {initialized ? (
            <View style={styles.emptyActionsRow}>
              <Pressable
                accessibilityRole="button"
                onPress={openInStore}
                style={[styles.outlineButton, styles.activeChip]}
              >
                <Text style={[styles.buttonText, styles.activeText]}>
                  前往书城影视一键启用
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={openMarket}
                style={styles.outlineButton}
              >
                <Text style={styles.buttonText}>去源市场挑选</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : (
        <View style={styles.section}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.sourceList}
          >
            {sources.map((entry) => {
              const active = entry.id === activeSourceId;
              return (
                <Pressable
                  key={entry.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setChosenSourceId(entry.id);
                    setSelectedCategoryId(undefined);
                    setQuery('');
                    setDraft('');
                    setPage(1);
                  }}
                  style={[styles.outlineButton, active && styles.activeChip]}
                >
                  <Text
                    style={[styles.buttonText, active && styles.activeText]}
                    numberOfLines={1}
                  >
                    {entry.name}
                    {entry.protocol === 'm3u_iptv' ? ' · 直播' : ''}
                    {entry.videoQuality === 'premium' ? ' · 优质' : entry.videoQuality === 'hd' ? ' · 高清' : ''}
                    {entry.adult ? ' · 18+' : ''}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.searchRow}>
            <TextInput
              accessibilityLabel="搜索当前影视源"
              value={draft}
              onChangeText={setDraft}
              onSubmitEditing={search}
              placeholder="搜索当前影视源…"
              placeholderTextColor={colors.text.secondary}
              returnKeyType="search"
              maxLength={80}
              style={styles.input}
            />
            <Pressable
              accessibilityRole="button"
              onPress={search}
              style={styles.outlineButton}
            >
              <Text style={styles.buttonText}>搜索</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={viewMode === 'grid' ? '切换列表视图' : '切换网格视图'}
              onPress={() => setViewMode((m) => (m === 'grid' ? 'list' : 'grid'))}
              style={styles.outlineButton}
            >
              <Text style={styles.buttonText}>
                {viewMode === 'grid' ? '列表' : '网格'}
              </Text>
            </Pressable>
          </View>

          {visibleCategories.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sourceList}
            >
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: !selectedCategoryId }}
                onPress={() => {
                  setSelectedCategoryId(undefined);
                  setPage(1);
                }}
                style={[
                  styles.categoryChip,
                  !selectedCategoryId && styles.categoryChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.categoryChipText,
                    !selectedCategoryId && styles.categoryChipTextActive,
                  ]}
                >
                  全部
                </Text>
              </Pressable>
              {visibleCategories.map((cat) => {
                const active = selectedCategoryId === cat.id;
                return (
                  <Pressable
                    key={cat.id}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setSelectedCategoryId(cat.id);
                      setPage(1);
                    }}
                    style={[
                      styles.categoryChip,
                      active && styles.categoryChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.categoryChipText,
                        active && styles.categoryChipTextActive,
                      ]}
                    >
                      {cat.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {!current ? (
            <View style={styles.statusCard}>
              <ActivityIndicator color={GREEN} accessibilityLabel="正在加载片单" />
              <Text style={styles.secondary}>正在加载片单…</Text>
            </View>
          ) : current.error ? (
            <View style={styles.statusCard}>
              <Text accessibilityRole="alert" style={styles.description}>
                {current.error}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => setRequestVersion((version) => version + 1)}
                style={styles.outlineButton}
              >
                <Text style={styles.buttonText}>重试</Text>
              </Pressable>
            </View>
          ) : current.data ? (
            <View style={styles.section}>
              {current.data.items.length === 0 ? (
                <Text style={styles.secondary}>
                  {query ? '没有找到匹配的影片。' : '这个影视源暂时没有影片。'}
                </Text>
              ) : viewMode === 'grid' ? (
                <View style={styles.gridStack}>
                  {gridRows.map((row, rowIdx) => (
                    <View key={`row-${rowIdx}`} style={styles.gridRow}>
                      {row.map((item) => (
                        <View key={item.id} style={styles.gridCell}>
                          <VideoPosterCard
                            video={item}
                            width={posterWidth}
                            watchRecord={watchByVideoId.get(item.id) ?? null}
                            highlightQuery={query || undefined}
                            onPress={() => setSelectedVideo(item)}
                          />
                        </View>
                      ))}
                      {row.length < gridColumns
                        ? Array.from({ length: gridColumns - row.length }).map(
                            (_, fillerIdx) => (
                              <View
                                key={`filler-${rowIdx}-${fillerIdx}`}
                                style={styles.gridCell}
                              />
                            )
                          )
                        : null}
                    </View>
                  ))}
                </View>
              ) : (
                <View style={styles.listStack}>
                  {current.data.items.map((item) => (
                    <VideoListRow
                      key={item.id}
                      video={item}
                      watchRecord={watchByVideoId.get(item.id) ?? null}
                      highlightQuery={query || undefined}
                      onPress={() => setSelectedVideo(item)}
                    />
                  ))}
                </View>
              )}

              {page > 1 || current.data.nextPage !== null ? (
                <View style={styles.pagination}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={page === 1}
                    accessibilityState={{ disabled: page === 1 }}
                    onPress={() => setPage(page - 1)}
                    style={[styles.outlineButton, page === 1 && styles.disabled]}
                  >
                    <Text style={styles.buttonText}>上一页</Text>
                  </Pressable>
                  <Text style={styles.secondary}>第 {page} 页</Text>
                  <Pressable
                    accessibilityRole="button"
                    disabled={current.data.nextPage === null}
                    accessibilityState={{ disabled: current.data.nextPage === null }}
                    onPress={() => {
                      if (current.data?.nextPage) setPage(current.data.nextPage);
                    }}
                    style={[
                      styles.outlineButton,
                      current.data.nextPage === null && styles.disabled,
                    ]}
                  >
                    <View style={styles.nextBtnInner}>
                      <Text style={styles.buttonText}>下一页</Text>
                      <ChevronIcon size={13} color={GREEN} />
                    </View>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>
      )}

      <VideoDetailSheet
        visible={selectedVideo !== null}
        video={selectedVideo}
        sourceName={source?.name}
        sourceId={activeSourceId ?? ''}
        enforceHd={Boolean(source?.videoQuality)}
        watchRecord={
          selectedVideo ? (watchByVideoId.get(selectedVideo.id) ?? null) : null
        }
        onClose={() => setSelectedVideo(null)}
        onSaveWatchProgress={handleSaveWatchProgress}
        onUpdateSeriesPrefs={handleUpdateSeriesPrefs}
      />
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  back: {
    minHeight: 44,
    minWidth: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heading: {
    flex: 1,
    fontSize: 24,
    fontWeight: '700',
    color: colors.text.primary,
  },
  section: {
    gap: spacing.md,
  },
  sourceList: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  input: {
    flex: 1,
    minHeight: 42,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    backgroundColor: colors.bg.surface,
    color: colors.text.primary,
    fontSize: 14,
  },
  outlineButton: {
    alignSelf: 'flex-start',
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderColor: colors.border.subtle,
    borderWidth: 1,
    backgroundColor: colors.bg.surface,
  },
  buttonText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: GREEN,
  },
  activeChip: {
    backgroundColor: CINEMA_SLATE,
    borderColor: CINEMA_SLATE,
  },
  activeText: {
    color: '#FFFFFF',
  },
  categoryChip: {
    minHeight: 34,
    paddingHorizontal: 13,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  categoryChipActive: {
    backgroundColor: CINEMA_SLATE,
    borderColor: CINEMA_SLATE,
  },
  categoryChipText: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.text.secondary,
  },
  categoryChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text.primary,
  },
  secondary: {
    color: colors.text.secondary,
    fontSize: 13,
    lineHeight: 19,
  },
  description: {
    color: colors.text.primary,
    fontSize: 15,
    lineHeight: 23,
  },
  statusCard: {
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.lg,
    backgroundColor: colors.bg.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border.subtle,
  },
  emptyActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  gridStack: {
    gap: 16,
  },
  gridRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    ...(Platform.OS === 'web'
      ? ({
          contentVisibility: 'auto',
          containIntrinsicSize: '180px 260px',
        } as unknown as ViewStyle)
      : {}),
  },
  gridCell: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  listStack: {
    gap: 10,
  },
  pagination: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 4,
  },
  nextBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  disabled: {
    opacity: 0.4,
  },
});
