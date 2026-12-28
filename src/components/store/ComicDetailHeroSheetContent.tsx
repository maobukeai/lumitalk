import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewStyle,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import type { BookSourceBookItem, ComicReadingHint } from '../../domain/types';
import type { ComicChapterPreviewResult, ComicPreviewChapter } from '../../infrastructure/bookSource/comicPreviewClient';
import type { ComicWatchRecord } from '../../infrastructure/bookSource/comicWatchHistory';
import { partKey, readableIssue } from '../../infrastructure/offline/model';
import { mediaDownloads, type MediaRequest } from '../../infrastructure/offline/queue';
import { allComicChapters, comicRequest, type ComicTarget } from '../../infrastructure/offline/requests';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { BookIcon, CheckIcon, PlusIcon, RefreshIcon } from '../Icons';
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
} from '../downloads/episodeDownloadModeLogic';
import { useDownloads } from '../downloads/useDownloads';
import { useReduceMotion } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { resolveComicImageUrlForWeb, type ComicPageRef } from '../reader/comicManifest';
import { ComicPosterCover } from './ComicPosterCard';
import type { ComicPreviewChapterItem } from './ComicChapterPreviewList';
import type { SourcePreviewContent } from './SourcePreviewCard';
import {
  buildComicDetailChapterCells,
  buildComicDetailHeroSummary,
  resolveComicDetailPrimaryCta,
} from './comicDetailLogic';

const WEB_NOWRAP_STYLE =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap', flexShrink: 0 } as Record<string, unknown>)
    : null;

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return `rgba(24, 121, 86, ${alpha})`;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function SortGlyph({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path
        d="M7 4v16m0 0-3.5-3.5M7 20l3.5-3.5M14 7h6M14 12h4M14 17h2"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

type StripPreviewState =
  | { status: 'idle' }
  | { status: 'loading'; progress: number | null }
  | { status: 'ready'; pages: readonly ComicPageRef[]; totalPages: number; chapterTitle?: string }
  | { status: 'error'; message: string };

function StripThumb({
  page,
  active,
  fluid = false,
  onPress,
}: {
  page: ComicPageRef;
  active: boolean;
  fluid?: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const [usingFallback, setUsingFallback] = useState(false);
  const [forceProxy, setForceProxy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const raw = usingFallback ? page.fallbackSrc : page.src ?? page.fallbackSrc;
  const uri =
    raw && Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(raw, { forceProxy })
      : raw;
  const fallback = !usingFallback && page.fallbackSrc !== raw ? page.fallbackSrc : undefined;

  const handleErr = useCallback(() => {
    if (Platform.OS === 'web' && !forceProxy && raw) {
      const proxied = resolveComicImageUrlForWeb(raw, { forceProxy: true });
      if (proxied && proxied !== uri) {
        setForceProxy(true);
        return;
      }
    }
    if (fallback) {
      setUsingFallback(true);
      setForceProxy(false);
    } else {
      setFailed(true);
    }
  }, [fallback, forceProxy, raw, uri]);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`预览第 ${page.index + 1} 页`}
      style={({ pressed }) => [
        styles.stripThumbFrame,
        fluid && styles.stripThumbFrameFluid,
        {
          backgroundColor: palette.surfaceSubtle,
          borderColor: active ? palette.pine : palette.hairline,
          borderWidth: active ? 2 : 1,
        },
        pressed && styles.pressed,
      ]}
    >
      {!loaded && !failed ? (
        <ActivityIndicator style={StyleSheet.absoluteFill} size="small" color={palette.pine} />
      ) : null}
      {uri && !failed ? (
        <Image
          key={uri}
          source={{ uri }}
          resizeMode="cover"
          onLoad={() => setLoaded(true)}
          onError={handleErr}
          style={styles.stripThumbImg}
        />
      ) : (
        <Text style={[styles.stripThumbErrText, { color: palette.muted }]}>失败</Text>
      )}
      <View
        style={[
          styles.stripThumbBadge,
          { backgroundColor: isDark ? 'rgba(0,0,0,0.65)' : 'rgba(18,28,24,0.56)' },
        ]}
      >
        <Text style={styles.stripThumbBadgeText}>P{page.index + 1}</Text>
      </View>
    </Pressable>
  );
}

function LightboxPreviewImage({
  page,
  onRetry,
}: {
  page: ComicPageRef;
  onRetry: () => void;
}): React.JSX.Element {
  const { palette } = useAppTheme();
  const [usingFallback, setUsingFallback] = useState(false);
  const [forceProxy, setForceProxy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const raw = usingFallback ? page.fallbackSrc : page.src ?? page.fallbackSrc;
  const uri =
    raw && Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(raw, { forceProxy })
      : raw;
  const fallback = !usingFallback && page.fallbackSrc !== raw ? page.fallbackSrc : undefined;

  const handleErr = useCallback(() => {
    if (Platform.OS === 'web' && !forceProxy && raw) {
      const proxied = resolveComicImageUrlForWeb(raw, { forceProxy: true });
      if (proxied && proxied !== uri) {
        setForceProxy(true);
        return;
      }
    }
    if (fallback) {
      setUsingFallback(true);
      setForceProxy(false);
    } else {
      setFailed(true);
    }
  }, [fallback, forceProxy, raw, uri]);

  if (!uri || failed) {
    return (
      <View style={[styles.previewErrorRow, { borderColor: palette.hairline }]}>
        <Text style={[styles.previewErrorText, { color: palette.muted }]}>该页图暂时无法显示</Text>
        <Pressable
          onPress={onRetry}
          hitSlop={resolveTouchHitSlop(32)}
          style={[styles.previewRetryBtn, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}
        >
          <Text style={[styles.previewRetryText, { color: palette.pine }]}>重试</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.lightboxFrame,
        { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline },
      ]}
    >
      {!loaded ? (
        <ActivityIndicator style={StyleSheet.absoluteFill} size="small" color={palette.pine} />
      ) : null}
      <Image
        key={uri}
        source={{ uri }}
        resizeMode="contain"
        onLoad={() => setLoaded(true)}
        onError={handleErr}
        style={styles.lightboxImg}
      />
    </View>
  );
}

export interface ComicDetailHeroMeta {
  readonly modeLabel?: string | null;
  readonly languageLabel?: string | null;
  readonly statusLabel?: string | null;
  readonly readingHint?: ComicReadingHint | null;
}

export interface ComicDetailHeroSheetContentProps {
  readonly book: BookSourceBookItem;
  readonly coverUri?: string | null;
  readonly coverColor: string;
  readonly comicMeta?: ComicDetailHeroMeta | null;
  readonly sourceName?: string;
  readonly isCompact?: boolean;
  readonly isOnlineComic: boolean;
  readonly downloadActions?: React.ReactNode;
  /** 融合方案 A：在线漫画选话卡片内原地双态离线缓存配置 */
  readonly chapterDownload?: {
    readonly target: ComicTarget;
    readonly preview: ComicChapterPreviewResult;
  } | null;
  readonly hasNoReadableChapters: boolean;
  readonly followed: boolean;
  readonly imported: boolean;
  readonly addingToShelf?: boolean;
  readonly watchRecord?: ComicWatchRecord | null;
  readonly detailError?: string | null;
  readonly stageBar?: React.ReactNode;
  readonly canRetryPrivateCover?: boolean;
  readonly retryingPrivateCover?: boolean;
  readonly onRetryPrivateCover?: () => void;
  readonly onPrimaryRead: () => void;
  readonly onToggleFollowOrAdd: () => void;
  readonly canLoadPreview: boolean;
  readonly loadPreview?: (
    signal: AbortSignal,
    onProgress: (ratio: number | null) => void,
    forceRefresh: boolean
  ) => Promise<SourcePreviewContent>;
  readonly chapters: readonly ComicPreviewChapterItem[];
  readonly totalChaptersCount: number;
  readonly chaptersLoading?: boolean;
  readonly chaptersError?: string | null;
  readonly chaptersNote?: string | null;
  readonly hasMoreChapters?: boolean;
  readonly loadingMoreChapters?: boolean;
  readonly loadMoreChaptersError?: string | null;
  readonly onLoadMoreChapters?: () => void;
  readonly onSelectChapter: (chapter: ComicPreviewChapterItem, canonicalIndex: number) => void;
  readonly onRetryChapters?: () => void;
}

/**
 * 方案 A · 氛围光晕冰透海报卡（漫画详情重设计 + 强化动效）
 *
 * - 封面柔和取色氛围光晕 + 悬浮立体海报（无冗余贴纸裁切）；
 * - 单状态轻标 + 去噪元信息行 + 可展开简介；
 * - 松柏绿流光主 CTA 按钮 + 弹性触感「追漫 / 已追漫」（彻底消除双「++」）；
 * - 紧凑可折叠「画风试看」横滑胶片条（按需展开缩略图与大图，不再空占大白框）；
 * - 2 列等宽序号徽章 + 真标题章节网格（与阅读器冰透目录浮岛完全同家族），含排序旋切与列表错落重排动效。
 */
export function ComicDetailHeroSheetContent({
  book,
  coverUri,
  coverColor,
  comicMeta,
  sourceName,
  isCompact = false,
  isOnlineComic,
  downloadActions,
  chapterDownload = null,
  hasNoReadableChapters,
  followed,
  imported,
  addingToShelf = false,
  watchRecord,
  detailError,
  stageBar,
  canRetryPrivateCover = false,
  retryingPrivateCover = false,
  onRetryPrivateCover,
  onPrimaryRead,
  onToggleFollowOrAdd,
  canLoadPreview,
  loadPreview,
  chapters,
  totalChaptersCount,
  chaptersLoading = false,
  chaptersError = null,
  chaptersNote = null,
  hasMoreChapters = false,
  loadingMoreChapters = false,
  loadMoreChaptersError = null,
  onLoadMoreChapters,
  onSelectChapter,
  onRetryChapters,
}: ComicDetailHeroSheetContentProps): React.JSX.Element {
  const isWeb = Platform.OS === 'web';
  const useNative = !isWeb;
  const reduceMotion = useReduceMotion();
  const { isDark, palette } = useAppTheme();

  const [descExpanded, setDescExpanded] = useState(false);
  const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  const [chaptersExpanded, setChaptersExpanded] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [selectedPreviewIdx, setSelectedPreviewIdx] = useState<number | null>(null);
  const [previewState, setPreviewState] = useState<StripPreviewState>({ status: 'idle' });
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewAttemptedRef = useRef(false);

  // ---- 同卡双态离线缓存（方案 A）----
  const { rows: downloadRows, error: downloadStoreError } = useDownloads();
  const [cacheMode, setCacheMode] = useState(false);
  const [selectedCacheKeys, setSelectedCacheKeys] = useState<Set<string>>(() => new Set());
  const [cacheNotice, setCacheNotice] = useState('');
  const [cacheProblem, setCacheProblem] = useState('');
  const [cacheSubmitting, setCacheSubmitting] = useState(false);
  const [fullDownloadChapters, setFullDownloadChapters] = useState<ComicPreviewChapter[] | null>(null);
  const [loadingFullDownloadList, setLoadingFullDownloadList] = useState(false);
  const loadFullAbortRef = useRef<AbortController | null>(null);

  // ---- 强化动效系统（全部遵循 reduceMotion）----
  const heroAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const coverScale = useRef(new Animated.Value(reduceMotion ? 1 : 0.92)).current;
  const actionsAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const bodyAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const sheenAnim = useRef(new Animated.Value(0)).current;
  const followPopAnim = useRef(new Animated.Value(1)).current;
  const sortSpinAnim = useRef(new Animated.Value(0)).current;
  const listFlowAnim = useRef(new Animated.Value(1)).current;
  const previewAnim = useRef(new Animated.Value(0)).current;

  // 每次切换漫画时重置折叠/试看态并触发 3 段式错落进场 + 顶部冰晶扫光
  useEffect(() => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    previewAttemptedRef.current = false;
    loadFullAbortRef.current?.abort();
    loadFullAbortRef.current = null;
    setDescExpanded(false);
    setOrder('asc');
    setChaptersExpanded(false);
    setPreviewExpanded(false);
    setSelectedPreviewIdx(null);
    setPreviewState({ status: 'idle' });
    setCacheMode(false);
    setSelectedCacheKeys(new Set());
    setCacheNotice('');
    setCacheProblem('');
    setFullDownloadChapters(null);
    setLoadingFullDownloadList(false);
    previewAnim.setValue(0);
    sortSpinAnim.setValue(0);

    if (reduceMotion) {
      heroAnim.setValue(1);
      coverScale.setValue(1);
      actionsAnim.setValue(1);
      bodyAnim.setValue(1);
      return;
    }

    heroAnim.setValue(0);
    coverScale.setValue(0.92);
    actionsAnim.setValue(0);
    bodyAnim.setValue(0);
    sheenAnim.setValue(0);

    const enter = Animated.parallel([
      Animated.spring(heroAnim, {
        toValue: 1,
        tension: 210,
        friction: 22,
        useNativeDriver: useNative,
      }),
      Animated.spring(coverScale, {
        toValue: 1,
        tension: 230,
        friction: 18,
        useNativeDriver: useNative,
      }),
      Animated.sequence([
        Animated.delay(55),
        Animated.spring(actionsAnim, {
          toValue: 1,
          tension: 220,
          friction: 22,
          useNativeDriver: useNative,
        }),
      ]),
      Animated.sequence([
        Animated.delay(105),
        Animated.spring(bodyAnim, {
          toValue: 1,
          tension: 205,
          friction: 23,
          useNativeDriver: useNative,
        }),
      ]),
      Animated.sequence([
        Animated.delay(140),
        Animated.timing(sheenAnim, {
          toValue: 1,
          duration: 720,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNative,
        }),
      ]),
    ]);
    enter.start();

    return () => {
      enter.stop();
      previewAbortRef.current?.abort();
      loadFullAbortRef.current?.abort();
    };
  }, [
    book.id,
    reduceMotion,
    useNative,
    heroAnim,
    coverScale,
    actionsAnim,
    bodyAnim,
    sheenAnim,
    previewAnim,
    sortSpinAnim,
  ]);

  const startStripPreview = useCallback(async () => {
    if (!loadPreview || previewAbortRef.current) return;
    const controller = new AbortController();
    previewAbortRef.current = controller;
    const forceRefresh = previewAttemptedRef.current;
    previewAttemptedRef.current = true;
    setPreviewState({ status: 'loading', progress: null });
    try {
      const content = await loadPreview(
        controller.signal,
        (ratio) => {
          if (previewAbortRef.current === controller && !controller.signal.aborted) {
            setPreviewState({ status: 'loading', progress: ratio });
          }
        },
        forceRefresh
      );
      if (controller.signal.aborted) return;
      if (content.kind !== 'images' || content.pages.length === 0) {
        throw new Error('暂未获取到可试看的漫画页图。');
      }
      setPreviewState({
        status: 'ready',
        pages: content.pages,
        totalPages: content.totalPages,
        chapterTitle: content.chapterTitle,
      });
    } catch (err: unknown) {
      if (!controller.signal.aborted) {
        setPreviewState({
          status: 'error',
          message:
            err instanceof Error && err.message.trim()
              ? err.message
              : '暂时无法加载试看页图，请重试。',
        });
      }
    } finally {
      if (previewAbortRef.current === controller) previewAbortRef.current = null;
    }
  }, [loadPreview]);

  const handleTogglePreview = useCallback(() => {
    if (previewExpanded) {
      previewAbortRef.current?.abort();
      previewAbortRef.current = null;
      setPreviewExpanded(false);
      setSelectedPreviewIdx(null);
      if (!reduceMotion) {
        Animated.timing(previewAnim, {
          toValue: 0,
          duration: 180,
          useNativeDriver: useNative,
        }).start();
      } else {
        previewAnim.setValue(0);
      }
      return;
    }

    setPreviewExpanded(true);
    if (!reduceMotion) {
      previewAnim.setValue(0);
      Animated.spring(previewAnim, {
        toValue: 1,
        tension: 240,
        friction: 22,
        useNativeDriver: useNative,
      }).start();
    } else {
      previewAnim.setValue(1);
    }
    if (previewState.status === 'idle' || previewState.status === 'error') {
      void startStripPreview();
    }
  }, [previewExpanded, previewState.status, reduceMotion, useNative, previewAnim, startStripPreview]);

  const handlePressFollow = useCallback(() => {
    if (!reduceMotion) {
      followPopAnim.setValue(0.88);
      Animated.spring(followPopAnim, {
        toValue: 1,
        tension: 300,
        friction: 13,
        useNativeDriver: useNative,
      }).start();
    }
    onToggleFollowOrAdd();
  }, [reduceMotion, useNative, followPopAnim, onToggleFollowOrAdd]);

  const handleToggleOrder = useCallback(() => {
    const nextOrder = order === 'asc' ? 'desc' : 'asc';
    setOrder(nextOrder);
    if (!reduceMotion) {
      Animated.spring(sortSpinAnim, {
        toValue: nextOrder === 'desc' ? 1 : 0,
        tension: 260,
        friction: 18,
        useNativeDriver: useNative,
      }).start();
      listFlowAnim.setValue(0.68);
      Animated.spring(listFlowAnim, {
        toValue: 1,
        tension: 230,
        friction: 20,
        useNativeDriver: useNative,
      }).start();
    }
  }, [order, reduceMotion, useNative, sortSpinAnim, listFlowAnim]);

  const summary = useMemo(
    () =>
      buildComicDetailHeroSummary({
        author: book.author,
        sourceName,
        modeLabel: comicMeta?.modeLabel ?? undefined,
        languageLabel: comicMeta?.languageLabel ?? undefined,
        totalChaptersCount,
        statusFallbackLabel: comicMeta?.statusLabel ?? undefined,
        isOnlineComic,
        hasNoReadableChapters,
        followed,
        imported,
      }),
    [
      book.author,
      sourceName,
      comicMeta?.modeLabel,
      comicMeta?.languageLabel,
      comicMeta?.statusLabel,
      totalChaptersCount,
      isOnlineComic,
      hasNoReadableChapters,
      followed,
      imported,
    ]
  );

  const primaryCta = useMemo(
    () =>
      resolveComicDetailPrimaryCta({
        isOnlineComic,
        hasNoReadableChapters,
        watchRecord,
        addingToShelf,
        imported,
      }),
    [isOnlineComic, hasNoReadableChapters, watchRecord, addingToShelf, imported]
  );

  const chapterCells = useMemo(
    () =>
      buildComicDetailChapterCells({
        chapters: fullDownloadChapters ?? chapters,
        order,
        activeChapterId: watchRecord?.chapterId || null,
        activeChapterIndex:
          watchRecord && (watchRecord.chapterId || watchRecord.pageIndex > 0)
            ? watchRecord.chapterIndex
            : null,
      }),
    [fullDownloadChapters, chapters, order, watchRecord]
  );

  const downloadEnabled = Boolean(
    chapterDownload && (fullDownloadChapters ?? chapterDownload.preview.chapters).length > 0
  );
  const downloadChapterList = useMemo(
    () => (chapterDownload ? (fullDownloadChapters ?? chapterDownload.preview.chapters) : []),
    [chapterDownload, fullDownloadChapters]
  );
  const downloadRequestsById = useMemo(() => {
    const reqMap = new Map<string, { key: string; req: MediaRequest }>();
    const allKeys: string[] = [];
    if (!chapterDownload) return { reqMap, allKeys };
    downloadChapterList.forEach((ch, idx) => {
      const req = comicRequest(chapterDownload.target, ch, idx);
      const key = partKey(req.part);
      reqMap.set(ch.id, { key, req });
      allKeys.push(key);
    });
    return { reqMap, allKeys };
  }, [chapterDownload, downloadChapterList]);

  const currentChapterEntry = useMemo(() => {
    const activeId = watchRecord?.chapterId;
    if (activeId && downloadRequestsById.reqMap.has(activeId)) {
      return downloadRequestsById.reqMap.get(activeId) ?? null;
    }
    const first = downloadChapterList[0];
    return first ? (downloadRequestsById.reqMap.get(first.id) ?? null) : null;
  }, [watchRecord?.chapterId, downloadRequestsById.reqMap, downloadChapterList]);

  const downloadSummary = useMemo(
    () =>
      summarizePartDownloads(
        downloadRequestsById.allKeys,
        downloadRows,
        currentChapterEntry?.key ?? null
      ),
    [downloadRequestsById.allKeys, downloadRows, currentChapterEntry?.key]
  );

  const pulseListMotion = useCallback(() => {
    if (reduceMotion) return;
    listFlowAnim.setValue(0.76);
    Animated.spring(listFlowAnim, {
      toValue: 1,
      tension: 245,
      friction: 20,
      useNativeDriver: useNative,
    }).start();
  }, [listFlowAnim, reduceMotion, useNative]);

  const handleToggleCacheMode = useCallback(() => {
    setCacheMode((prev) => {
      const next = !prev;
      if (!next) setSelectedCacheKeys(new Set());
      setCacheProblem('');
      return next;
    });
    pulseListMotion();
  }, [pulseListMotion]);

  const handleToggleSelectChapterKey = useCallback(
    (key: string) => {
      if (!canSelectPartForDownload(key, downloadRows)) {
        const existing = downloadRows.get(key);
        if (existing?.status === 'running' || existing?.status === 'waiting') {
          mediaDownloads.pause(key);
          setCacheNotice('已暂停该话下载');
        } else if (existing?.status === 'paused') {
          mediaDownloads.resume(key);
          setCacheNotice('已继续该话下载');
        } else if (existing?.status === 'saved') {
          setCacheNotice(OFFLINE_LOCATION_HINT);
        }
        return;
      }
      setSelectedCacheKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    },
    [downloadRows]
  );

  const selectedCacheCount = useMemo(() => {
    let count = 0;
    selectedCacheKeys.forEach((k) => {
      if (canSelectPartForDownload(k, downloadRows)) count += 1;
    });
    return count;
  }, [selectedCacheKeys, downloadRows]);

  const currentChapterQuickAction = useMemo(
    () =>
      resolveCurrentPartQuickAction(
        currentChapterEntry ? downloadRows.get(currentChapterEntry.key) : undefined,
        '话'
      ),
    [currentChapterEntry, downloadRows]
  );

  const handleQuickDownloadCurrentChapter = useCallback(async () => {
    if (!currentChapterEntry) return;
    setCacheProblem('');
    try {
      if (currentChapterQuickAction.kind === 'pause') {
        mediaDownloads.pause(currentChapterEntry.key);
        setCacheNotice('已暂停当前话下载');
        return;
      }
      if (currentChapterQuickAction.kind === 'resume') {
        mediaDownloads.resume(currentChapterEntry.key);
        setCacheNotice('已继续当前话下载');
        return;
      }
      if (currentChapterQuickAction.kind === 'saved') {
        setCacheNotice(OFFLINE_LOCATION_HINT);
        return;
      }
      setCacheSubmitting(true);
      const count = await mediaDownloads.enqueue([currentChapterEntry.req]);
      setCacheNotice(count > 0 ? `已加入离线队列，${OFFLINE_LOCATION_HINT}` : OFFLINE_LOCATION_HINT);
    } catch (err) {
      setCacheProblem(readableIssue(err));
    } finally {
      setCacheSubmitting(false);
    }
  }, [currentChapterEntry, currentChapterQuickAction.kind]);

  const handleConfirmSelectedChapters = useCallback(async () => {
    const chosen: MediaRequest[] = [];
    downloadRequestsById.reqMap.forEach(({ key, req }) => {
      if (selectedCacheKeys.has(key) && canSelectPartForDownload(key, downloadRows)) {
        chosen.push(req);
      }
    });
    if (!chosen.length) return;
    setCacheProblem('');
    setCacheSubmitting(true);
    try {
      const count = await mediaDownloads.enqueue(chosen);
      setSelectedCacheKeys(new Set());
      setCacheMode(false);
      pulseListMotion();
      setCacheNotice(
        count > 0
          ? `已添加 ${count} 话到缓存队列，${OFFLINE_LOCATION_HINT}`
          : OFFLINE_LOCATION_HINT
      );
    } catch (err) {
      setCacheProblem(readableIssue(err));
    } finally {
      setCacheSubmitting(false);
    }
  }, [downloadRequestsById.reqMap, selectedCacheKeys, downloadRows, pulseListMotion]);

  const handleRetryChapterDownloadError = useCallback(async () => {
    const targetKey = downloadSummary.firstErrorKey ?? currentChapterEntry?.key;
    if (!targetKey) return;
    let found: MediaRequest | null = null;
    downloadRequestsById.reqMap.forEach(({ key, req }) => {
      if (key === targetKey) found = req;
    });
    if (!found) return;
    setCacheProblem('');
    try {
      await mediaDownloads.enqueue([found]);
      setCacheNotice('已重新提交下载任务');
    } catch (err) {
      setCacheProblem(readableIssue(err));
    }
  }, [downloadSummary.firstErrorKey, currentChapterEntry?.key, downloadRequestsById.reqMap]);

  const handleLoadFullDownloadChapters = useCallback(() => {
    if (!chapterDownload || loadingFullDownloadList || fullDownloadChapters) return;
    loadFullAbortRef.current?.abort();
    const controller = new AbortController();
    loadFullAbortRef.current = controller;
    setLoadingFullDownloadList(true);
    setCacheProblem('');
    void allComicChapters(chapterDownload.target, chapterDownload.preview, controller.signal)
      .then(
        (all) => {
          if (!controller.signal.aborted) {
            setFullDownloadChapters(all);
            setChaptersExpanded(true);
            setCacheNotice(`已载入全部 ${all.length} 话`);
          }
        },
        () => {
          if (!controller.signal.aborted) {
            setCacheProblem('暂时无法加载后续目录，请重试。');
          }
        }
      )
      .finally(() => {
        if (loadFullAbortRef.current === controller) loadFullAbortRef.current = null;
        if (!controller.signal.aborted) setLoadingFullDownloadList(false);
      });
  }, [chapterDownload, loadingFullDownloadList, fullDownloadChapters]);

  const cachePalette: CacheMotionPalette = useMemo(
    () => ({
      ink: palette.ink,
      ink2: palette.ink,
      muted: palette.muted,
      cardBg: palette.surfaceElevated,
      subtleBg: palette.surfaceSubtle,
      border: palette.hairlineStrong,
      accent: palette.pine,
      accentBright: palette.pine,
      accentSoft: palette.pineSoft,
      accentBorder: palette.pineBorder,
      amber: isDark ? palette.warm : '#C25B1E',
      amberSoft: palette.warmSoft,
      amberBorder: isDark ? 'rgba(244, 192, 120, 0.36)' : 'rgba(200, 96, 36, 0.28)',
      isDark,
    }),
    [palette, isDark]
  );

  const INITIAL_CHAPTER_LIMIT = 16;
  const canExpandChapters = chapterCells.length > INITIAL_CHAPTER_LIMIT;
  const visibleCells =
    canExpandChapters && !chaptersExpanded && !cacheMode
      ? chapterCells.slice(0, INITIAL_CHAPTER_LIMIT)
      : chapterCells;

  const visibleChapterKeys = useMemo(
    () =>
      visibleCells
        .map((c) => downloadRequestsById.reqMap.get(c.chapter.id)?.key)
        .filter((k): k is string => Boolean(k)),
    [visibleCells, downloadRequestsById.reqMap]
  );
  const allVisibleChaptersSelect = useMemo(
    () => areAllVisiblePartsSelected(visibleChapterKeys, selectedCacheKeys, downloadRows),
    [visibleChapterKeys, selectedCacheKeys, downloadRows]
  );
  const cacheErrorText = cacheProblem || downloadStoreError || downloadSummary.firstErrorMessage || '';

  const solidBtnText = isDark ? '#081611' : '#FFFFFF';
  const glassCardStyle: ViewStyle = {
    backgroundColor: palette.surfaceTranslucent,
    borderColor: palette.hairline,
    ...(isWeb
      ? ({
          backdropFilter: 'blur(16px) saturate(185%)',
          WebkitBackdropFilter: 'blur(16px) saturate(185%)',
          boxShadow: isDark
            ? `0 12px 30px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${palette.specularRim}`
            : `0 8px 24px rgba(24, 38, 32, 0.06), inset 0 1px 0 ${palette.specularRim}`,
        } as unknown as ViewStyle)
      : {}),
  };

  const heroY = heroAnim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  const actionsY = actionsAnim.interpolate({ inputRange: [0, 1], outputRange: [14, 0] });
  const bodyY = bodyAnim.interpolate({ inputRange: [0, 1], outputRange: [16, 0] });
  const listY = listFlowAnim.interpolate({ inputRange: [0.68, 1], outputRange: [6, 0] });
  const sortRotate = sortSpinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });
  const sheenX = sheenAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-180, 420],
  });
  const sheenOpacity = sheenAnim.interpolate({
    inputRange: [0, 0.25, 0.78, 1],
    outputRange: [0, 0.75, 0.35, 0],
  });

  const statusPillBg =
    summary.statusPill.tone === 'accent'
      ? palette.pineSoft
      : summary.statusPill.tone === 'warm'
        ? palette.warmSoft
        : palette.surfaceSubtle;
  const statusPillColor =
    summary.statusPill.tone === 'accent'
      ? palette.pine
      : summary.statusPill.tone === 'warm'
        ? isDark
          ? palette.warm
          : '#B95419'
        : palette.muted;

  const isSecondaryActive = isOnlineComic ? followed : imported;
  const secondaryLabel = isOnlineComic
    ? followed
      ? '已追漫'
      : '追漫'
    : imported
      ? '已入架'
      : book.format === 'comic' ? '加入追漫架' : '下载到书架';

  const descriptionText = book.description?.trim() ?? '';
  const displayedTotal =
    totalChaptersCount > chapters.length ? totalChaptersCount : chapters.length;

  return (
    <View style={styles.root} testID="comic-detail-scheme-a">
      {/* 第一层：氛围光晕冰透海报主卡（纯净立体封面 + 去噪信息层级） */}
      <Animated.View
        style={[
          styles.heroCard,
          glassCardStyle,
          { opacity: heroAnim, transform: [{ translateY: heroY }] },
        ]}
      >
        {/* 封面取色氛围光晕 */}
        {isWeb ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundImage: isDark
                  ? `radial-gradient(ellipse 88% 85% at 16% 10%, ${hexToRgba(coverColor, 0.26)}, transparent 70%), radial-gradient(ellipse 68% 65% at 88% 12%, rgba(86, 206, 162, 0.12), transparent 72%)`
                  : `radial-gradient(ellipse 90% 85% at 16% 10%, ${hexToRgba(coverColor, 0.24)}, transparent 72%), radial-gradient(ellipse 70% 65% at 88% 12%, rgba(242, 184, 150, 0.16), transparent 72%)`,
              } as unknown as ViewStyle,
            ]}
          />
        ) : null}

        {/* 进场斜向冰晶扫光 */}
        {isWeb && !reduceMotion ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.heroSheenStrip,
              {
                opacity: sheenOpacity,
                transform: [{ translateX: sheenX }, { skewX: '-22deg' }],
                backgroundImage: isDark
                  ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.14), transparent)'
                  : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
              } as unknown as ViewStyle,
            ]}
          />
        ) : null}

        <View style={styles.heroRow}>
          {/* 左侧悬浮立体封面（不贴角标，画面纯净不被裁切） */}
          <Animated.View
            style={[
              styles.coverColumn,
              { transform: [{ scale: coverScale }] },
            ]}
          >
            <View
              style={[
                styles.coverShadowWrap,
                isWeb
                  ? ({
                      boxShadow: isDark
                        ? '0 14px 28px rgba(0,0,0,0.48)'
                        : '0 12px 26px rgba(18,32,26,0.20)',
                    } as unknown as ViewStyle)
                  : null,
              ]}
            >
              <ComicPosterCover
                width={isCompact ? 86 : 96}
                height={isCompact ? 116 : 128}
                coverUri={coverUri}
                title={book.title}
                coverColor={coverColor}
                readingHint={comicMeta?.readingHint ?? undefined}
                shelved={false}
                showModeBadge={false}
                showStatusBadge={false}
                borderRadius={14}
              />
            </View>

            {canRetryPrivateCover && onRetryPrivateCover ? (
              <Pressable
                onPress={onRetryPrivateCover}
                hitSlop={resolveTouchHitSlop(32)}
                disabled={retryingPrivateCover}
                accessibilityRole="button"
                accessibilityLabel="重试加载私有源封面"
                style={({ pressed }) => [
                  styles.retryCoverBtn,
                  { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder },
                  pressed && styles.pressed,
                ]}
              >
                {retryingPrivateCover ? (
                  <ActivityIndicator size="small" color={palette.pine} />
                ) : (
                  <RefreshIcon size={11} color={palette.pine} />
                )}
                <Text style={[styles.retryCoverText, { color: palette.pine }]} numberOfLines={1}>
                  {retryingPrivateCover ? '加载中' : '重试封面'}
                </Text>
              </Pressable>
            ) : null}
          </Animated.View>

          {/* 右侧去噪信息：单状态轻标 + 标题 + 作者/源/形态 + 简介 */}
          <View style={styles.heroInfoCol}>
            <View style={styles.heroTopMeta}>
              <View style={[styles.statusPill, { backgroundColor: statusPillBg }]}>
                <Text style={[styles.statusPillText, { color: statusPillColor }, WEB_NOWRAP_STYLE]}>
                  {summary.statusPill.label}
                </Text>
              </View>
              {summary.countLangText ? (
                <Text
                  style={[styles.countLangText, { color: palette.muted }]}
                  numberOfLines={1}
                >
                  {summary.countLangText}
                </Text>
              ) : null}
            </View>

            <Text style={[styles.heroTitle, { color: palette.ink }]} numberOfLines={2}>
              {book.title}
            </Text>

            {summary.byline ? (
              <Text style={[styles.heroByline, { color: palette.muted }]} numberOfLines={1}>
                {summary.byline}
              </Text>
            ) : null}

            {descriptionText ? (
              <View style={styles.heroDescWrap}>
                <Text
                  style={[styles.heroDesc, { color: palette.muted }]}
                  numberOfLines={descExpanded ? undefined : 2}
                >
                  {descriptionText}
                </Text>
                {descriptionText.length > 56 ? (
                  <Pressable
                    onPress={() => setDescExpanded((v) => !v)}
                    hitSlop={resolveTouchHitSlop(28)}
                    accessibilityRole="button"
                    aria-expanded={descExpanded}
                    style={styles.descToggleHit}
                  >
                    <Text style={[styles.descToggleText, { color: palette.pine }]}>
                      {descExpanded ? '收起简介' : '展开全文'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </Animated.View>

      {stageBar}

      {/* 第二层：主操作双胶囊（松柏绿渐变主 CTA + 干净单「+ 追漫 / ✓ 已追漫」） */}
      <Animated.View
        style={[
          styles.actionsRow,
          { opacity: actionsAnim, transform: [{ translateY: actionsY }] },
        ]}
      >
        <Pressable
          testID="comic-detail-primary-cta"
          disabled={primaryCta.disabled}
          accessibilityState={{ disabled: primaryCta.disabled }}
          onPress={onPrimaryRead}
          accessibilityRole="button"
          accessibilityLabel={`${primaryCta.label}《${book.title}》`}
          style={({ pressed }) => [
            styles.primaryBtn,
            { backgroundColor: palette.pine },
            isWeb && !primaryCta.disabled
              ? ({
                  backgroundImage: isDark
                    ? 'linear-gradient(135deg, #2DC48B 0%, #1B9367 100%)'
                    : 'linear-gradient(135deg, #1E7D5B 0%, #135A41 100%)',
                  boxShadow: isDark
                    ? '0 8px 20px rgba(34, 184, 130, 0.28), inset 0 1px 0 rgba(255,255,255,0.28)'
                    : '0 8px 18px rgba(24, 121, 86, 0.26), inset 0 1px 0 rgba(255,255,255,0.28)',
                } as unknown as ViewStyle)
              : null,
            primaryCta.disabled && styles.primaryBtnDisabled,
            !primaryCta.disabled && pressed && styles.pressed,
          ]}
        >
          {addingToShelf ? (
            <ActivityIndicator size="small" color={solidBtnText} />
          ) : (
            <BookIcon size={15} color={solidBtnText} />
          )}
          <Text
            style={[styles.primaryBtnText, { color: solidBtnText }, WEB_NOWRAP_STYLE]}
            numberOfLines={1}
          >
            {primaryCta.label}
          </Text>
        </Pressable>

        <Animated.View style={{ transform: [{ scale: followPopAnim }], flexShrink: 0 }}>
          <Pressable
            testID="comic-detail-follow-btn"
            disabled={!isOnlineComic && addingToShelf}
            onPress={handlePressFollow}
            accessibilityRole="button"
            accessibilityState={{ selected: isSecondaryActive }}
            accessibilityLabel={!isOnlineComic ? secondaryLabel : isSecondaryActive ? `取消追漫《${book.title}》` : `追漫《${book.title}》`}
            style={({ pressed }) => [
              styles.followBtn,
              isSecondaryActive
                ? {
                    backgroundColor: palette.pineSoft,
                    borderColor: palette.pineBorder,
                  }
                : {
                    backgroundColor: palette.surfaceTranslucent,
                    borderColor: palette.hairlineStrong,
                  },
              pressed && styles.pressed,
            ]}
          >
            {isSecondaryActive ? (
              <CheckIcon size={13.5} color={palette.pine} strokeWidth={2.5} />
            ) : (
              <PlusIcon size={14} color={palette.ink} strokeWidth={2.2} />
            )}
            <Text
              style={[
                styles.followBtnText,
                { color: isSecondaryActive ? palette.pine : palette.ink },
                WEB_NOWRAP_STYLE,
              ]}
              numberOfLines={1}
            >
              {secondaryLabel}
            </Text>
          </Pressable>
        </Animated.View>
      </Animated.View>

      {downloadActions}

      {detailError ? (
        <View
          style={[
            styles.errorBanner,
            {
              backgroundColor: isDark ? 'rgba(220, 76, 62, 0.16)' : '#FCECE8',
              borderColor: isDark ? 'rgba(255, 118, 102, 0.34)' : 'rgba(200, 75, 49, 0.22)',
            },
          ]}
          accessibilityRole="alert"
        >
          <Text style={[styles.errorBannerText, { color: isDark ? '#FF9A8B' : '#9F3721' }]}>
            {detailError}
          </Text>
        </View>
      ) : null}

      {/* 第三层：紧凑可折叠「画风试看」横滑胶片条 + 2 列真标题徽章目录 */}
      <Animated.View
        style={[
          styles.bodyStack,
          { opacity: bodyAnim, transform: [{ translateY: bodyY }] },
        ]}
      >
        {canLoadPreview && loadPreview ? (
          <View
            testID="comic-detail-strip-preview"
            style={[styles.previewCard, glassCardStyle]}
          >
            <View style={styles.previewHeadRow}>
              <View style={styles.previewHeadLeft}>
                <View style={[styles.previewDot, { backgroundColor: palette.pine }]} />
                <Text style={[styles.previewTitle, { color: palette.ink }]}>画风试看</Text>
                <Text style={[styles.previewHint, { color: palette.muted }]} numberOfLines={1}>
                  {previewState.status === 'ready'
                    ? previewState.chapterTitle || `共 ${previewState.totalPages || previewState.pages.length} 页`
                    : '首话实拍缩略图'}
                </Text>
              </View>
              <Pressable
                testID="comic-detail-preview-toggle"
                onPress={handleTogglePreview}
                hitSlop={resolveTouchHitSlop(32)}
                accessibilityRole="button"
                aria-expanded={previewExpanded}
                accessibilityLabel={previewExpanded ? '收起画风试看' : '展开画风试看'}
                style={({ pressed }) => [
                  styles.previewTogglePill,
                  { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder },
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.previewToggleText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>
                  {previewExpanded ? '收起' : '展开试看'}
                </Text>
              </Pressable>
            </View>

            {previewExpanded ? (
              <Animated.View
                style={[
                  styles.previewExpandedBody,
                  { opacity: previewAnim },
                ]}
              >
                {previewState.status === 'loading' ? (
                  <View style={styles.previewLoadingRow}>
                    <ActivityIndicator size="small" color={palette.pine} />
                    <Text style={[styles.previewHint, { color: palette.muted }]}>
                      {previewState.progress === null
                        ? '正在拉取首话试看页图…'
                        : `正在加载 ${Math.floor(previewState.progress * 100)}%`}
                    </Text>
                  </View>
                ) : previewState.status === 'error' ? (
                  <View style={styles.previewErrorRow} accessibilityRole="alert">
                    <Text style={[styles.previewErrorText, { color: palette.muted }]}>
                      {previewState.message}
                    </Text>
                    <Pressable
                      onPress={() => void startStripPreview()}
                      hitSlop={resolveTouchHitSlop(32)}
                      style={[styles.previewRetryBtn, { backgroundColor: palette.pineSoft, borderColor: palette.pineBorder }]}
                    >
                      <Text style={[styles.previewRetryText, { color: palette.pine }]}>重试</Text>
                    </Pressable>
                  </View>
                ) : previewState.status === 'ready' ? (
                  <>
                    {previewState.pages.length <= 3 ? (
                      <View style={styles.stripRowFluid}>
                        {previewState.pages.map((page, idx) => (
                          <StripThumb
                            key={`${page.index}-${page.src ?? page.fallbackSrc ?? idx}`}
                            page={page}
                            active={selectedPreviewIdx === idx}
                            fluid
                            onPress={() =>
                              setSelectedPreviewIdx((prev) => (prev === idx ? null : idx))
                            }
                          />
                        ))}
                      </View>
                    ) : (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.stripRow}
                      >
                        {previewState.pages.map((page, idx) => (
                          <StripThumb
                            key={`${page.index}-${page.src ?? page.fallbackSrc ?? idx}`}
                            page={page}
                            active={selectedPreviewIdx === idx}
                            onPress={() =>
                              setSelectedPreviewIdx((prev) => (prev === idx ? null : idx))
                            }
                          />
                        ))}
                      </ScrollView>
                    )}
                    {selectedPreviewIdx !== null && previewState.pages[selectedPreviewIdx] ? (
                      <LightboxPreviewImage
                        key={`lb-${selectedPreviewIdx}`}
                        page={previewState.pages[selectedPreviewIdx]!}
                        onRetry={() => void startStripPreview()}
                      />
                    ) : null}
                  </>
                ) : null}
              </Animated.View>
            ) : null}
          </View>
        ) : null}

        {/* 2 列真标题徽章章节目录（融合方案 A · 同卡双态离线缓存） */}
        {isOnlineComic ? (
          <View
            testID="comic-detail-chapter-section"
            style={[styles.chapterCard, glassCardStyle]}
          >
            <View style={styles.chapterHeadRow}>
              <View style={styles.chapterHeadLeft}>
                <Text style={[styles.chapterTitle, { color: palette.ink }]}>
                  {cacheMode ? '选话缓存' : '选话阅读'}
                </Text>
                {cacheMode ? (
                  <Text numberOfLines={1} style={[styles.chapterCacheSub, { color: palette.muted }]}>
                    {downloadSummary.savedCount > 0
                      ? `已下 ${downloadSummary.savedCount} 话${downloadSummary.totalSizeLabel ? ` · ${downloadSummary.totalSizeLabel}` : ''}`
                      : '点选下方加入队列'}
                  </Text>
                ) : displayedTotal > 0 ? (
                  <View
                    style={[
                      styles.chapterCountPill,
                      { backgroundColor: palette.surfaceSubtle, borderColor: palette.hairline },
                    ]}
                  >
                    <Text style={[styles.chapterCountText, { color: palette.muted }]}>
                      {hasMoreChapters && !fullDownloadChapters
                        ? `已载 ${chapterCells.length} 话`
                        : `01–${String(Math.max(displayedTotal, chapterCells.length)).padStart(2, '0')}`}
                    </Text>
                  </View>
                ) : null}
              </View>

              <View style={styles.chapterHeadActions}>
                {!cacheMode ? (
                  <>
                    {chapterCells.length > 1 ? (
                      <Pressable
                        testID="comic-detail-sort-btn"
                        onPress={handleToggleOrder}
                        hitSlop={resolveTouchHitSlop(32)}
                        accessibilityRole="button"
                        accessibilityLabel={order === 'asc' ? '切换为倒序排列' : '切换为正序排列'}
                        style={({ pressed }) => [
                          styles.sortPillBtn,
                          {
                            backgroundColor:
                              order === 'desc' ? palette.pineSoft : palette.surfaceElevated,
                            borderColor:
                              order === 'desc' ? palette.pineBorder : palette.hairlineStrong,
                          },
                          pressed && styles.pressed,
                        ]}
                      >
                        <Animated.View style={{ transform: [{ rotate: sortRotate }] }}>
                          <SortGlyph color={order === 'desc' ? palette.pine : palette.ink} />
                        </Animated.View>
                        <Text
                          style={[
                            styles.sortPillText,
                            { color: order === 'desc' ? palette.pine : palette.ink },
                            WEB_NOWRAP_STYLE,
                          ]}
                        >
                          {order === 'asc' ? '正序' : '倒序'}
                        </Text>
                      </Pressable>
                    ) : null}
                    {downloadEnabled ? (
                      <CacheTogglePill
                        testID="comic-detail-cache-toggle"
                        savedCount={downloadSummary.savedCount}
                        activeCount={downloadSummary.activeCount}
                        errorCount={downloadSummary.errorCount}
                        palette={cachePalette}
                        accessibilityLabel="进入选话离线缓存模式"
                        onPress={handleToggleCacheMode}
                      />
                    ) : null}
                  </>
                ) : (
                  <>
                    {chapterDownload?.preview.hasMoreChapters && !fullDownloadChapters ? (
                      <Pressable
                        hitSlop={resolveTouchHitSlop(28)}
                        disabled={loadingFullDownloadList}
                        accessibilityRole="button"
                        onPress={handleLoadFullDownloadChapters}
                        style={({ pressed }) => [
                          styles.cacheHeaderActionPill,
                          {
                            backgroundColor: palette.surfaceElevated,
                            borderColor: palette.hairlineStrong,
                            opacity: loadingFullDownloadList ? 0.5 : pressed ? 0.72 : 1,
                          },
                        ]}
                      >
                        <Text style={[styles.cacheHeaderActionText, { color: palette.ink }, WEB_NOWRAP_STYLE]}>
                          {loadingFullDownloadList ? '加载中…' : '载入全部'}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      testID="comic-detail-cache-select-all"
                      hitSlop={resolveTouchHitSlop(28)}
                      disabled={allVisibleChaptersSelect.selectableCount === 0}
                      accessibilityRole="button"
                      onPress={() => {
                        const { nextSelected } = toggleSelectVisibleParts(
                          visibleChapterKeys,
                          selectedCacheKeys,
                          downloadRows
                        );
                        setSelectedCacheKeys(nextSelected);
                      }}
                      style={({ pressed }) => [
                        styles.cacheHeaderActionPill,
                        {
                          backgroundColor: palette.pineSoft,
                          borderColor: palette.pineBorder,
                          opacity:
                            allVisibleChaptersSelect.selectableCount === 0
                              ? 0.45
                              : pressed
                                ? 0.72
                                : 1,
                        },
                      ]}
                    >
                      <Text style={[styles.cacheHeaderActionText, { color: palette.pine }, WEB_NOWRAP_STYLE]}>
                        {allVisibleChaptersSelect.allSelected ? '取消全选' : '全选'}
                      </Text>
                    </Pressable>
                    <Pressable
                      testID="comic-detail-cache-done"
                      hitSlop={resolveTouchHitSlop(28)}
                      accessibilityRole="button"
                      onPress={handleToggleCacheMode}
                      style={({ pressed }) => [
                        styles.cacheHeaderActionPill,
                        {
                          backgroundColor: palette.surfaceSubtle,
                          borderColor: palette.hairlineStrong,
                        },
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.cacheHeaderActionText, { color: palette.ink }, WEB_NOWRAP_STYLE]}>
                        完成
                      </Text>
                    </Pressable>
                  </>
                )}
              </View>
            </View>

            {cacheErrorText ? (
              <CacheStatusStrip
                tone="error"
                message={cacheErrorText}
                retryLabel="重试"
                palette={cachePalette}
                onRetry={() => void handleRetryChapterDownloadError()}
              />
            ) : cacheNotice ? (
              <CacheStatusStrip
                tone="info"
                message={cacheNotice}
                palette={cachePalette}
                onDismiss={() => setCacheNotice('')}
              />
            ) : null}

            {chaptersLoading ? (
              <View style={styles.chapterLoadingRow}>
                <ActivityIndicator size="small" color={palette.pine} />
                <Text style={[styles.previewHint, { color: palette.muted }]}>
                  正在加载在线章节目录…
                </Text>
              </View>
            ) : chaptersError ? (
              <View style={styles.previewErrorRow} accessibilityRole="alert">
                <Text
                  style={[
                    styles.previewErrorText,
                    { color: isDark ? '#FF9A8B' : '#9F3721' },
                  ]}
                >
                  {chaptersError}
                </Text>
                {onRetryChapters ? (
                  <Pressable
                    onPress={onRetryChapters}
                    hitSlop={resolveTouchHitSlop(32)}
                    style={[
                      styles.previewRetryBtn,
                      { backgroundColor: palette.surfaceElevated, borderColor: palette.pineBorder },
                    ]}
                  >
                    <Text style={[styles.previewRetryText, { color: palette.pine }]}>重试</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : visibleCells.length === 0 ? (
              <View style={styles.chapterEmptyWrap}>
                <Text style={[styles.previewHint, { color: palette.subtle }]}>
                  {hasMoreChapters
                    ? '当前页暂无可读章节，可继续加载后续章节。'
                    : chaptersNote || '该来源暂未返回站内可读章节。'}
                </Text>
                {!hasMoreChapters && onRetryChapters ? (
                  <Pressable
                    onPress={onRetryChapters}
                    hitSlop={resolveTouchHitSlop(32)}
                    style={[
                      styles.previewRetryBtn,
                      {
                        backgroundColor: palette.surfaceElevated,
                        borderColor: palette.pineBorder,
                        alignSelf: 'flex-start',
                      },
                    ]}
                  >
                    <Text style={[styles.previewRetryText, { color: palette.pine }]}>重试</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <>
                <Animated.View
                  style={[
                    styles.chapterGrid2,
                    { opacity: listFlowAnim, transform: [{ translateY: listY }] },
                  ]}
                >
                  {visibleCells.map((cell) => {
                    const dlEntry = downloadRequestsById.reqMap.get(cell.chapter.id);
                    const dlKey = dlEntry?.key ?? null;
                    const dlVisual = resolvePartDownloadVisual(
                      dlKey ? downloadRows.get(dlKey) : undefined
                    );
                    const isSaved = dlVisual.status === 'saved';
                    const isActiveDl =
                      dlVisual.status === 'running' ||
                      dlVisual.status === 'waiting' ||
                      dlVisual.status === 'paused';
                    const isErrorDl = dlVisual.status === 'error';
                    const isPicked = Boolean(
                      cacheMode && dlKey && !dlVisual.locked && selectedCacheKeys.has(dlKey)
                    );
                    const isLockedInCache = cacheMode && dlVisual.locked;
                    const highlighted = cacheMode ? isPicked : cell.isActive;

                    const cellPressable = (
                      <Pressable
                        testID={`comic-detail-ch-${cell.canonicalIndex}`}
                        onPress={() => {
                          if (cacheMode && dlKey) {
                            handleToggleSelectChapterKey(dlKey);
                          } else {
                            onSelectChapter(cell.chapter, cell.canonicalIndex);
                          }
                        }}
                        accessibilityRole={cacheMode ? 'checkbox' : 'button'}
                        accessibilityState={
                          cacheMode ? { checked: isPicked } : { selected: cell.isActive }
                        }
                        accessibilityLabel={
                          cacheMode
                            ? `${isPicked ? '取消缓存' : '选择缓存'} 第 ${cell.badge} 话 ${cell.cleanTitle}${dlVisual.badgeText ? `，${dlVisual.badgeText}` : ''}`
                            : `阅读第 ${cell.badge} 话 ${cell.cleanTitle}${isSaved ? '，已离线缓存' : ''}`
                        }
                        style={({ pressed }) => [
                          styles.chapterCell,
                          cacheMode && styles.chapterCellInBounce,
                          highlighted
                            ? {
                                backgroundColor: palette.pineSoft,
                                borderColor: cacheMode ? palette.pine : palette.pineBorder,
                                borderWidth: 1.5,
                              }
                            : {
                                backgroundColor: palette.surfaceElevated,
                                borderColor: palette.hairline,
                                borderWidth: 1,
                              },
                          isLockedInCache && { opacity: 0.68 },
                          pressed && styles.pressed,
                        ]}
                      >
                        {isActiveDl && dlVisual.progressPct > 0 ? (
                          <View
                            pointerEvents="none"
                            style={[
                              styles.chapterProgressFill,
                              {
                                width: `${dlVisual.progressPct}%` as `${number}%`,
                                backgroundColor: palette.pineSoft,
                              },
                            ]}
                          />
                        ) : null}

                        <View
                          style={[
                            styles.chapterBadge,
                            {
                              backgroundColor: highlighted
                                ? palette.pine
                                : isDark
                                  ? 'rgba(255,255,255,0.10)'
                                  : 'rgba(25, 94, 71, 0.08)',
                            },
                          ]}
                        >
                          {isPicked ? (
                            <CheckIcon size={11} color={solidBtnText} strokeWidth={2.8} />
                          ) : (
                            <Text
                              style={[
                                styles.chapterBadgeText,
                                {
                                  color: highlighted
                                    ? solidBtnText
                                    : isDark
                                      ? 'rgba(235,245,240,0.82)'
                                      : 'rgba(25, 74, 59, 0.78)',
                                },
                              ]}
                              numberOfLines={1}
                            >
                              {cell.badge}
                            </Text>
                          )}
                        </View>
                        <Text
                          style={[
                            styles.chapterCellTitle,
                            {
                              color: highlighted
                                ? palette.pine
                                : isLockedInCache
                                  ? palette.muted
                                  : palette.ink,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {cell.cleanTitle}
                        </Text>

                        {/* 右侧状态角标：缓存中进度 / 已离线绿勾 / 勾选空圆 / 当前在读圆点 */}
                        {isActiveDl ? (
                          <Text style={[styles.chapterDlBadgeText, { color: palette.pine }]}>
                            {dlVisual.badgeText}
                          </Text>
                        ) : isSaved ? (
                          <View
                            style={[
                              styles.chapterSavedChip,
                              { backgroundColor: palette.pineSoft },
                            ]}
                          >
                            <CheckIcon size={10} color={palette.pine} strokeWidth={2.8} />
                          </View>
                        ) : cacheMode ? (
                          <View
                            style={[
                              styles.chapterPickCircle,
                              {
                                borderColor: isPicked ? palette.pine : palette.hairlineStrong,
                                backgroundColor: isPicked ? palette.pine : 'transparent',
                              },
                            ]}
                          >
                            {isPicked ? (
                              <CheckIcon size={8.5} color={solidBtnText} strokeWidth={3} />
                            ) : null}
                          </View>
                        ) : isErrorDl ? (
                          <View style={styles.chapterErrDot} />
                        ) : cell.isActive ? (
                          <View
                            style={[styles.activeDot, { backgroundColor: palette.pine }]}
                          />
                        ) : null}
                      </Pressable>
                    );

                    if (cacheMode) {
                      return (
                        <CachePickBounce
                          key={`${cell.chapter.id}-${cell.canonicalIndex}`}
                          picked={isPicked}
                          style={styles.chapterCellSlot}
                        >
                          {cellPressable}
                        </CachePickBounce>
                      );
                    }
                    return (
                      <React.Fragment key={`${cell.chapter.id}-${cell.canonicalIndex}`}>
                        {cellPressable}
                      </React.Fragment>
                    );
                  })}
                </Animated.View>

                {canExpandChapters && !cacheMode ? (
                  <Pressable
                    onPress={() => setChaptersExpanded((v) => !v)}
                    hitSlop={resolveTouchHitSlop(32)}
                    accessibilityRole="button"
                    accessibilityLabel={
                      chaptersExpanded
                        ? '收起部分章节'
                        : `展开全部 ${chapterCells.length} 话`
                    }
                    style={({ pressed }) => [
                      styles.expandAllBtn,
                      {
                        backgroundColor: palette.surfaceElevated,
                        borderColor: palette.pineBorder,
                      },
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={[styles.expandAllText, { color: palette.pine }]}>
                      {chaptersExpanded
                        ? '收起部分章节'
                        : `展开全部 ${chapterCells.length} 话`}
                    </Text>
                  </Pressable>
                ) : null}

                {cacheMode ? (
                  <CacheActionDock
                    unit="话"
                    selectedCount={selectedCacheCount}
                    quickActionLabel={currentChapterQuickAction.label}
                    quickActionDisabled={currentChapterQuickAction.disabled}
                    busy={cacheSubmitting}
                    palette={cachePalette}
                    onQuickCurrent={() => void handleQuickDownloadCurrentChapter()}
                    onConfirmSelected={() => void handleConfirmSelectedChapters()}
                  />
                ) : downloadSummary.savedCount > 0 || downloadSummary.activeCount > 0 ? (
                  <View style={styles.chapterOfflineFooter}>
                    <CheckIcon size={11} color={palette.pine} strokeWidth={2.6} />
                    <Text style={[styles.chapterOfflineFooterText, { color: palette.muted }]}>
                      {downloadSummary.savedCount > 0
                        ? `已离线 ${downloadSummary.savedCount} 话${downloadSummary.totalSizeLabel ? ` · ${downloadSummary.totalSizeLabel}` : ''}`
                        : `正在缓存 ${downloadSummary.activeCount} 话`}
                      {downloadSummary.savedCount > 0 && downloadSummary.activeCount > 0
                        ? ` · 队列中 ${downloadSummary.activeCount} 话`
                        : ''}
                    </Text>
                  </View>
                ) : null}
              </>
            )}

            {hasMoreChapters && onLoadMoreChapters ? (
              <View style={styles.loadMoreWrap}>
                {loadMoreChaptersError ? (
                  <Text
                    style={[
                      styles.previewErrorText,
                      { color: isDark ? '#FF9A8B' : '#9F3721' },
                    ]}
                  >
                    {loadMoreChaptersError}
                  </Text>
                ) : null}
                <Pressable
                  disabled={loadingMoreChapters}
                  hitSlop={resolveTouchHitSlop(32)}
                  onPress={() => {
                    setChaptersExpanded(true);
                    onLoadMoreChapters();
                  }}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.expandAllBtn,
                    {
                      backgroundColor: palette.surfaceElevated,
                      borderColor: palette.pineBorder,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 7,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  {loadingMoreChapters ? (
                    <ActivityIndicator size="small" color={palette.pine} />
                  ) : null}
                  <Text style={[styles.expandAllText, { color: palette.pine }]}>
                    {loadingMoreChapters
                      ? '正在加载后续章节…'
                      : loadMoreChaptersError
                        ? '重试加载后续章节'
                        : '加载更多章节'}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {chaptersNote &&
            (chaptersLoading || chaptersError || visibleCells.length > 0 || hasMoreChapters) ? (
              <Text style={[styles.chapterNote, { color: palette.muted }]}>
                {chaptersNote}
              </Text>
            ) : null}
          </View>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 12,
    paddingBottom: 14,
  },
  heroCard: {
    position: 'relative',
    overflow: 'hidden',
    borderRadius: 22,
    borderWidth: 1,
    padding: 14,
  },
  heroSheenStrip: {
    position: 'absolute',
    top: -16,
    bottom: -16,
    left: 0,
    width: 72,
    zIndex: 0,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 13,
    zIndex: 1,
  },
  coverColumn: {
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  coverShadowWrap: {
    borderRadius: 14,
  },
  retryCoverBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  retryCoverText: {
    fontSize: 11,
    fontWeight: '600',
  },
  heroInfoCol: {
    flex: 1,
    minWidth: 0,
    gap: 5,
    paddingTop: 2,
  },
  heroTopMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexWrap: 'wrap',
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  countLangText: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  heroTitle: {
    fontSize: 19,
    lineHeight: 24,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  heroByline: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: '500',
  },
  heroDescWrap: {
    marginTop: 2,
    gap: 3,
  },
  heroDesc: {
    fontSize: 12,
    lineHeight: 18,
  },
  descToggleHit: {
    alignSelf: 'flex-start',
  },
  descToggleText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 999,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  primaryBtnDisabled: {
    opacity: 0.48,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
  followBtn: {
    minHeight: 46,
    minWidth: 96,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  followBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  errorBanner: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  errorBannerText: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  bodyStack: {
    gap: 12,
  },
  previewCard: {
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 10,
  },
  previewHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  previewHeadLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  previewDot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 4,
    flexShrink: 0,
  },
  previewTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 0,
  },
  previewHint: {
    fontSize: 12,
    flexShrink: 1,
  },
  previewTogglePill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  previewToggleText: {
    fontSize: 12,
    fontWeight: '700',
  },
  previewExpandedBody: {
    gap: 10,
  },
  previewLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  previewErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 4,
  },
  previewErrorText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 17,
  },
  previewRetryBtn: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
    flexShrink: 0,
  },
  previewRetryText: {
    fontSize: 12,
    fontWeight: '700',
  },
  stripRow: {
    gap: 8,
    paddingVertical: 2,
  },
  stripRowFluid: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  stripThumbFrame: {
    width: 72,
    height: 96,
    borderRadius: 11,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripThumbFrameFluid: {
    flex: 1,
    width: undefined,
    height: 112,
  },
  stripThumbImg: {
    width: '100%',
    height: '100%',
  },
  stripThumbErrText: {
    fontSize: 11,
  },
  stripThumbBadge: {
    position: 'absolute',
    right: 4,
    top: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
  },
  stripThumbBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  lightboxFrame: {
    height: 300,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  lightboxImg: {
    width: '100%',
    height: '100%',
  },
  chapterCard: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 14,
    gap: 11,
  },
  chapterHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  chapterHeadLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  chapterTitle: {
    fontSize: 14.5,
    fontWeight: '800',
  },
  chapterCacheSub: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  chapterHeadActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  cacheHeaderActionPill: {
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cacheHeaderActionText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  chapterCountPill: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  chapterCountText: {
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  sortPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    minHeight: 32,
  },
  sortPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  chapterLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 18,
  },
  chapterEmptyWrap: {
    gap: 8,
    paddingVertical: 8,
  },
  chapterGrid2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chapterCellSlot: {
    flexBasis: '48%',
    flexGrow: 1,
    maxWidth: '49%',
  },
  chapterCell: {
    position: 'relative',
    overflow: 'hidden',
    flexBasis: '48%',
    flexGrow: 1,
    maxWidth: '49%',
    minHeight: 42,
    borderRadius: 13,
    paddingHorizontal: 9,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  chapterCellInBounce: {
    flexBasis: 'auto',
    maxWidth: '100%',
    width: '100%',
  },
  chapterProgressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  chapterDlBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
    zIndex: 1,
  },
  chapterSavedChip: {
    width: 17,
    height: 17,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    zIndex: 1,
  },
  chapterPickCircle: {
    width: 15,
    height: 15,
    borderRadius: 8,
    borderWidth: 1.2,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    zIndex: 1,
  },
  chapterErrDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E58A35',
    flexShrink: 0,
    zIndex: 1,
  },
  chapterOfflineFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingTop: 2,
  },
  chapterOfflineFooterText: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  chapterBadge: {
    minWidth: 26,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  chapterBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  chapterCellTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    fontWeight: '600',
  },
  activeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  expandAllBtn: {
    alignSelf: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    minHeight: 34,
    justifyContent: 'center',
  },
  expandAllText: {
    fontSize: 12,
    fontWeight: '700',
  },
  loadMoreWrap: {
    gap: 8,
    paddingTop: 2,
  },
  chapterNote: {
    fontSize: 11.5,
    lineHeight: 17,
  },
  pressed: {
    opacity: 0.78,
    transform: [{ scale: 0.96 }],
  },
});
