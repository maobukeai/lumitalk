import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewStyle,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceConfig,
} from '../../domain/types';
import {
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
  type ComicPreviewChapter,
} from '../../infrastructure/bookSource/comicPreviewClient';
import {
  BackIcon,
  CheckIcon,
  ChevronIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
} from '../Icons';
import { useResponsiveLayout } from '../ScreenShell';
import {
  buildComicSpreads,
  clampComicPageIndex,
  findSpreadIndexForPage,
  resolveComicImageUrlForWeb,
  resolveRecommendedComicPrefs,
  shouldPreloadNextChapter,
  type ComicCanvasTheme,
  type ComicPageRef,
  type ComicReadingDirection,
  type ComicReadingMode,
} from './comicManifest';

const COMIC_READER_PREFS_KEY = 'lumitalk.onlineComic.prefs.v1';

interface OnlineComicPrefs {
  mode: ComicReadingMode;
  direction: ComicReadingDirection;
  canvasTheme: ComicCanvasTheme;
  webtoonMaxWidth: number;
  dataSaver: boolean;
}

const CANVAS_THEMES: Record<
  ComicCanvasTheme,
  {
    label: string;
    bg: string;
    chromeBg: string;
    panelBg: string;
    ink: string;
    muted: string;
    border: string;
    accent: string;
    accentSoft: string;
  }
> = {
  dark: {
    label: '暗夜影院',
    bg: '#0C0F12',
    chromeBg: 'rgba(15, 19, 24, 0.94)',
    panelBg: '#161C22',
    ink: '#F3F6F4',
    muted: 'rgba(232, 240, 236, 0.65)',
    border: 'rgba(255, 255, 255, 0.11)',
    accent: '#2EA478',
    accentSoft: 'rgba(46, 164, 120, 0.22)',
  },
  gray: {
    label: '中性影灰',
    bg: '#1F2328',
    chromeBg: 'rgba(28, 32, 38, 0.95)',
    panelBg: '#272C33',
    ink: '#F3F5F7',
    muted: 'rgba(232, 236, 242, 0.68)',
    border: 'rgba(255, 255, 255, 0.12)',
    accent: '#2EA478',
    accentSoft: 'rgba(46, 164, 120, 0.22)',
  },
  paper: {
    label: '柔白画纸',
    bg: '#F4F2EC',
    chromeBg: 'rgba(252, 250, 246, 0.96)',
    panelBg: '#FFFFFF',
    ink: '#1B211E',
    muted: '#5C6661',
    border: 'rgba(25, 74, 59, 0.11)',
    accent: '#195E47',
    accentSoft: 'rgba(25, 94, 71, 0.12)',
  },
};

const WEBTOON_WIDTH_PRESETS = [
  { label: '紧凑', value: 720 },
  { label: '舒适', value: 860 },
  { label: '宽屏', value: 1040 },
  { label: '铺满', value: 0 },
] as const;

export interface OnlineComicProgressPayload {
  chapterId: string;
  chapterTitle: string;
  chapterIndex: number;
  pageIndex: number;
  totalPages: number;
}

export interface OnlineComicReaderProps {
  visible: boolean;
  book: BookSourceBookItem | null;
  source: BookSourceConfig | null;
  catalog?: BookSourceCatalog | null;
  initialChapterIndex?: number;
  initialPageIndex?: number;
  followed?: boolean;
  onToggleFollow?: () => void;
  onSaveProgress?: (payload: OnlineComicProgressPayload) => void;
  onClose: () => void;
  testID?: string;
}

function TocListIcon({ size = 16, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Line x1="4" y1="6.5" x2="20" y2="6.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Line x1="4" y1="12" x2="20" y2="12" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <Line x1="4" y1="17.5" x2="14" y2="17.5" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

function SortIcon({ order, color }: { order: 'asc' | 'desc'; color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path
        d={
          order === 'asc'
            ? 'M7 4v16m0 0-3.5-3.5M7 20l3.5-3.5M14 7h6M14 12h4M14 17h2'
            : 'M7 20V4m0 0L3.5 7.5M7 4l3.5 3.5M14 7h2M14 12h4M14 17h6'
        }
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function CloseIcon({ size = 16, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M18 6 6 18M6 6l12 12" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

function ImageBrokenIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
      <Rect x="3" y="4" width="18" height="16" rx="2.5" stroke={color} strokeWidth={1.7} />
      <Path d="m4 17 5-5 4 4 3-3 4 4" stroke={color} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function loadSavedOnlineComicPrefs(
  hint: BookSourceBookItem['comicReadingHint'],
  isWide: boolean
): OnlineComicPrefs {
  const recommended = resolveRecommendedComicPrefs(hint, isWide);
  const defaults: OnlineComicPrefs = {
    mode: recommended.mode,
    direction: recommended.direction,
    canvasTheme: 'dark',
    webtoonMaxWidth: 860,
    dataSaver: false,
  };
  if (Platform.OS !== 'web') return defaults;
  try {
    const raw = (globalThis as { localStorage?: Storage }).localStorage?.getItem(
      COMIC_READER_PREFS_KEY
    );
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<OnlineComicPrefs>;
    return {
      mode:
        parsed.mode === 'webtoon' || parsed.mode === 'single' || parsed.mode === 'spread'
          ? parsed.mode
          : defaults.mode,
      direction:
        parsed.direction === 'rtl' || parsed.direction === 'ltr'
          ? parsed.direction
          : defaults.direction,
      canvasTheme:
        parsed.canvasTheme === 'dark' ||
        parsed.canvasTheme === 'gray' ||
        parsed.canvasTheme === 'paper'
          ? parsed.canvasTheme
          : defaults.canvasTheme,
      webtoonMaxWidth:
        typeof parsed.webtoonMaxWidth === 'number' && parsed.webtoonMaxWidth >= 0
          ? parsed.webtoonMaxWidth
          : defaults.webtoonMaxWidth,
      dataSaver: Boolean(parsed.dataSaver),
    };
  } catch {
    return defaults;
  }
}

function saveOnlineComicPrefs(prefs: OnlineComicPrefs): void {
  if (Platform.OS !== 'web') return;
  try {
    (globalThis as { localStorage?: Storage }).localStorage?.setItem(
      COMIC_READER_PREFS_KEY,
      JSON.stringify(prefs)
    );
  } catch {
    // ignore storage quota errors
  }
}

function formatChapterName(chapter: ComicPreviewChapter | null): string {
  if (!chapter) return '';
  const num = chapter.chapterNumber?.trim();
  const title = chapter.title?.trim();
  if (num && title && !title.includes(num)) {
    return `第 ${num} 话 · ${title}`;
  }
  if (title) return title;
  if (num) return `第 ${num} 话`;
  return `第 ${chapter.index + 1} 话`;
}

function warmWebImages(urls: readonly string[]): void {
  if (Platform.OS !== 'web') return;
  const ImgCtor = (globalThis as { Image?: new () => HTMLImageElement }).Image;
  if (!ImgCtor) return;
  for (const raw of urls) {
    const resolved = resolveComicImageUrlForWeb(raw);
    if (!resolved) continue;
    try {
      const img = new ImgCtor();
      img.decoding = 'async';
      img.src = resolved;
    } catch {
      // ignore prefetch errors
    }
  }
}

interface ComicStreamPageImageProps {
  page: ComicPageRef;
  pageNumber: number;
  variant: 'webtoon' | 'paged';
  theme: (typeof CANVAS_THEMES)[ComicCanvasTheme];
  viewportHeight: number;
  containerWidth: number;
  onImageMeasured?: (pageIndex: number, aspectRatio: number) => void;
}

const ComicStreamPageImage = React.memo(function ComicStreamPageImageImpl({
  page,
  pageNumber,
  variant,
  theme,
  viewportHeight,
  containerWidth,
  onImageMeasured,
}: ComicStreamPageImageProps): React.JSX.Element {
  const [useFallbackSrc, setUseFallbackSrc] = useState(false);
  const [forceProxy, setForceProxy] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [measuredRatio, setMeasuredRatio] = useState<number>(() =>
    page.width && page.height && page.height > 0 ? page.width / page.height : 0.7
  );

  const activeRawSrc =
    useFallbackSrc && page.fallbackSrc ? page.fallbackSrc : page.src ?? page.fallbackSrc ?? '';

  useEffect(() => {
    setUseFallbackSrc(false);
    setForceProxy(false);
    setRetryCount(0);
    setStatus(activeRawSrc ? 'loading' : 'error');
  }, [page.src, page.fallbackSrc]);

  const resolvedUri = useMemo(() => {
    if (!activeRawSrc) return '';
    if (Platform.OS !== 'web') return activeRawSrc;
    return resolveComicImageUrlForWeb(activeRawSrc, { forceProxy });
  }, [activeRawSrc, forceProxy]);

  const handleLoad = useCallback(
    (e: { nativeEvent?: { source?: { width?: number; height?: number } } }) => {
      setStatus('loaded');
      const w = e?.nativeEvent?.source?.width;
      const h = e?.nativeEvent?.source?.height;
      if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
        const ratio = w / h;
        setMeasuredRatio(ratio);
        onImageMeasured?.(page.index, ratio);
      }
    },
    [onImageMeasured, page.index]
  );

  const handleError = useCallback(() => {
    // 1. Auto-fallback to proxy once on Web if not yet proxied
    if (Platform.OS === 'web' && !forceProxy && /^https:\/\//i.test(activeRawSrc)) {
      const proxied = resolveComicImageUrlForWeb(activeRawSrc, { forceProxy: true });
      if (proxied && proxied !== resolvedUri) {
        setForceProxy(true);
        setStatus('loading');
        return;
      }
    }
    // 2. Fallback to secondary low-res URL if available
    if (!useFallbackSrc && page.fallbackSrc && page.fallbackSrc !== page.src) {
      setUseFallbackSrc(true);
      setForceProxy(false);
      setStatus('loading');
      return;
    }
    setStatus('error');
  }, [activeRawSrc, forceProxy, page.fallbackSrc, page.src, resolvedUri, useFallbackSrc]);

  const handleManualRetry = useCallback(() => {
    if (Platform.OS === 'web') {
      setForceProxy(true);
    }
    setRetryCount((n) => n + 1);
    setStatus('loading');
  }, []);

  if (status === 'error' || !resolvedUri) {
    return (
      <View
        style={[
          styles.pageErrorCard,
          {
            backgroundColor: theme.panelBg,
            borderColor: theme.border,
            minHeight: variant === 'webtoon' ? 220 : Math.min(360, viewportHeight * 0.55),
          },
        ]}
      >
        <ImageBrokenIcon color={theme.muted} />
        <Text style={[styles.pageErrorTitle, { color: theme.ink }]}>
          第 {pageNumber} 页图片加载失败
        </Text>
        <Text style={[styles.pageErrorSub, { color: theme.muted }]}>
          可能是图床网络波动或防盗链限制
        </Text>
        <Pressable
          onPress={handleManualRetry}
          accessibilityRole="button"
          accessibilityLabel={`重试第 ${pageNumber} 页（切换代理）`}
          style={({ pressed }) => [
            styles.pageRetryBtn,
            { backgroundColor: theme.accent },
            pressed && { opacity: 0.8 },
          ]}
        >
          <RefreshIcon size={13} color="#FFFFFF" strokeWidth={2.2} />
          <Text style={styles.pageRetryBtnText}>重试本页（切换代理）</Text>
        </Pressable>
      </View>
    );
  }

  if (variant === 'webtoon') {
    const safeRatio = Math.max(0.18, Math.min(3.5, measuredRatio || 0.7));
    const computedHeight =
      containerWidth > 0 ? Math.round(containerWidth / safeRatio) : Math.round(viewportHeight * 0.9);

    if (Platform.OS === 'web') {
      return (
        <View style={styles.webtoonPageBox}>
          {status === 'loading' ? (
            <View
              style={[
                styles.webtoonSkeleton,
                { minHeight: 280, backgroundColor: theme.panelBg },
              ]}
            >
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.pageNumHint, { color: theme.muted }]}>
                第 {pageNumber} 页
              </Text>
            </View>
          ) : null}
          <img
            key={`${resolvedUri}#${retryCount}`}
            src={resolvedUri}
            alt={page.alt || `第 ${pageNumber} 页`}
            loading="lazy"
            decoding="async"
            onLoad={(ev) => {
              const target = ev.currentTarget;
              setStatus('loaded');
              if (target.naturalWidth > 0 && target.naturalHeight > 0) {
                const ratio = target.naturalWidth / target.naturalHeight;
                setMeasuredRatio(ratio);
                onImageMeasured?.(page.index, ratio);
              }
            }}
            onError={handleError}
            style={{
              display: status === 'loading' ? 'none' : 'block',
              width: '100%',
              height: 'auto',
              userSelect: 'none',
              backgroundColor: theme.bg,
            }}
          />
        </View>
      );
    }

    return (
      <View style={[styles.webtoonPageBox, { height: computedHeight }]}>
        {status === 'loading' ? (
          <View style={[StyleSheet.absoluteFill, styles.pageLoadingOverlay]}>
            <ActivityIndicator size="small" color={theme.accent} />
          </View>
        ) : null}
        <Image
          key={`${resolvedUri}#${retryCount}`}
          source={{ uri: resolvedUri }}
          resizeMode="contain"
          onLoad={handleLoad}
          onError={handleError}
          style={{ width: '100%', height: computedHeight }}
        />
      </View>
    );
  }

  // Paged / Spread item
  const maxPageHeight = Math.max(280, viewportHeight - 116);
  if (Platform.OS === 'web') {
    return (
      <View style={[styles.pagedImageSlot, { maxHeight: maxPageHeight }]}>
        {status === 'loading' ? (
          <View style={styles.pageLoadingOverlay}>
            <ActivityIndicator size="small" color={theme.accent} />
            <Text style={[styles.pageNumHint, { color: theme.muted }]}>
              正在加载第 {pageNumber} 页…
            </Text>
          </View>
        ) : null}
        <img
          key={`${resolvedUri}#${retryCount}`}
          src={resolvedUri}
          alt={page.alt || `第 ${pageNumber} 页`}
          decoding="async"
          onLoad={(ev) => {
            const target = ev.currentTarget;
            setStatus('loaded');
            if (target.naturalWidth > 0 && target.naturalHeight > 0) {
              onImageMeasured?.(page.index, target.naturalWidth / target.naturalHeight);
            }
          }}
          onError={handleError}
          style={{
            display: status === 'loading' ? 'none' : 'block',
            maxWidth: '100%',
            maxHeight: maxPageHeight,
            width: 'auto',
            height: 'auto',
            objectFit: 'contain',
            userSelect: 'none',
          }}
        />
      </View>
    );
  }

  return (
    <View style={[styles.pagedImageSlot, { height: maxPageHeight, width: '100%' }]}>
      {status === 'loading' ? (
        <View style={[StyleSheet.absoluteFill, styles.pageLoadingOverlay]}>
          <ActivityIndicator size="small" color={theme.accent} />
        </View>
      ) : null}
      <Image
        key={`${resolvedUri}#${retryCount}`}
        source={{ uri: resolvedUri }}
        resizeMode="contain"
        onLoad={handleLoad}
        onError={handleError}
        style={{ width: '100%', height: maxPageHeight }}
      />
    </View>
  );
});

export function OnlineComicReader({
  visible,
  book,
  source,
  catalog,
  initialChapterIndex = 0,
  initialPageIndex = 0,
  followed = false,
  onToggleFollow,
  onSaveProgress,
  onClose,
  testID,
}: OnlineComicReaderProps): React.JSX.Element {
  const insets = useContext(SafeAreaInsetsContext);
  const { width, height } = useResponsiveLayout();
  const isWide = width >= 760;

  const [prefs, setPrefs] = useState<OnlineComicPrefs>(() =>
    loadSavedOnlineComicPrefs(book?.comicReadingHint, isWide)
  );
  const [chromeVisible, setChromeVisible] = useState(true);
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocOrder, setTocOrder] = useState<'asc' | 'desc'>('asc');
  const [tocSearch, setTocSearch] = useState('');

  // Chapter list state
  const [chapters, setChapters] = useState<ComicPreviewChapter[]>([]);
  const [totalChaptersCount, setTotalChaptersCount] = useState(0);
  const [hasMoreChapters, setHasMoreChapters] = useState(false);
  const [nextChapterOffset, setNextChapterOffset] = useState<number | undefined>(undefined);
  const [chaptersLoading, setChaptersLoading] = useState(false);
  const [loadingMoreChapters, setLoadingMoreChapters] = useState(false);
  const [chaptersError, setChaptersError] = useState<string | null>(null);
  const [chaptersReloadTick, setChaptersReloadTick] = useState(0);

  // Active chapter & page state
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [pages, setPages] = useState<ComicPageRef[]>([]);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [pagesReloadTick, setPagesReloadTick] = useState(0);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const [scrubWidth, setScrubWidth] = useState(0);
  const [webtoonContainerWidth, setWebtoonContainerWidth] = useState(0);

  const webtoonScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const prefetchedPagesRef = useRef<Map<string, ComicPageRef[]>>(new Map());
  const preloadingChapterKeysRef = useRef<Set<string>>(new Set());
  const pagePositionsRef = useRef<number[]>([]);
  const pendingInitialPageRef = useRef<number>(0);
  const hasRestoredInitialPageRef = useRef<boolean>(false);
  const lastSavedKeyRef = useRef<string>('');
  const onSaveProgressRef = useRef(onSaveProgress);
  onSaveProgressRef.current = onSaveProgress;

  const theme = CANVAS_THEMES[prefs.canvasTheme];
  const effectiveMode: ComicReadingMode =
    prefs.mode === 'spread' && !isWide ? 'single' : prefs.mode;

  const updatePrefs = useCallback((patch: Partial<OnlineComicPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveOnlineComicPrefs(next);
      return next;
    });
  }, []);

  // Reset reader session when opened for a book
  useEffect(() => {
    if (!visible || !book || !source) return;
    setPrefs(loadSavedOnlineComicPrefs(book.comicReadingHint, isWide));
    setChromeVisible(true);
    setTocOpen(false);
    setSettingsOpen(false);
    setTocSearch('');
    setChapters([]);
    setTotalChaptersCount(0);
    setHasMoreChapters(false);
    setNextChapterOffset(undefined);
    setChaptersError(null);
    setPages([]);
    setPagesError(null);
    prefetchedPagesRef.current.clear();
    preloadingChapterKeysRef.current.clear();
    pagePositionsRef.current = [];
    pendingInitialPageRef.current = Math.max(0, initialPageIndex);
    hasRestoredInitialPageRef.current = false;
    lastSavedKeyRef.current = '';
  }, [visible, book?.id, source?.id]);

  // 1. Fetch online chapter list lazily
  useEffect(() => {
    if (!visible || !book || !source) return;
    const controller = new AbortController();
    let cancelled = false;

    setChaptersLoading(true);
    setChaptersError(null);

    fetchComicChapterPreviewList({
      book,
      source,
      catalog,
      offset: 0,
      limit: 60,
      signal: controller.signal,
    })
      .then((res) => {
        if (cancelled) return;
        setChapters(res.chapters);
        setTotalChaptersCount(res.totalCount);
        setHasMoreChapters(Boolean(res.hasMoreChapters));
        setNextChapterOffset(res.nextOffset);
        const clampedChapter =
          res.chapters.length > 0
            ? Math.max(0, Math.min(initialChapterIndex, res.chapters.length - 1))
            : 0;
        setActiveChapterIdx(clampedChapter);
        setChaptersLoading(false);
      })
      .catch((err) => {
        if (cancelled || controller.signal.aborted) return;
        setChaptersError(
          err instanceof Error && err.message.trim()
            ? err.message
            : '加载漫画章节目录失败，请检查网络后重试。'
        );
        setChaptersLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [visible, book, source, catalog, initialChapterIndex, chaptersReloadTick]);

  const handleLoadMoreChapters = useCallback(async () => {
    if (!book || !source || loadingMoreChapters || !hasMoreChapters) return;
    const offset = nextChapterOffset ?? chapters.length;
    setLoadingMoreChapters(true);
    try {
      const res = await fetchComicChapterPreviewList({
        book,
        source,
        catalog,
        offset,
        limit: 60,
      });
      setChapters((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const merged = [...prev];
        for (const ch of res.chapters) {
          if (!seen.has(ch.id)) {
            seen.add(ch.id);
            merged.push(ch);
          }
        }
        return merged;
      });
      setTotalChaptersCount(res.totalCount);
      setHasMoreChapters(Boolean(res.hasMoreChapters));
      setNextChapterOffset(res.nextOffset);
    } catch {
      // keep existing chapters intact on transient failure
    } finally {
      setLoadingMoreChapters(false);
    }
  }, [book, source, catalog, loadingMoreChapters, hasMoreChapters, nextChapterOffset, chapters.length]);

  const activeChapter = chapters[activeChapterIdx] ?? null;
  const hasPrevChapter = activeChapterIdx > 0;
  const hasNextChapter = activeChapterIdx >= 0 && activeChapterIdx < chapters.length - 1;

  // 2. Resolve ONLY the active chapter's image pages on demand
  useEffect(() => {
    if (!visible || !book || !source || !activeChapter) return;
    const cacheKey = `${activeChapter.id}::${prefs.dataSaver ? 'saver' : 'hd'}`;
    const cached = prefetchedPagesRef.current.get(cacheKey);
    if (cached && cached.length > 0) {
      setPages(cached);
      setPagesError(null);
      setPagesLoading(false);
      const startPage = !hasRestoredInitialPageRef.current
        ? clampComicPageIndex(pendingInitialPageRef.current, cached.length)
        : 0;
      hasRestoredInitialPageRef.current = true;
      setCurrentPageIndex(startPage);
      pagePositionsRef.current = [];
      webtoonScrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setPagesLoading(true);
    setPagesError(null);
    setPages([]);
    pagePositionsRef.current = [];

    resolveOnlineComicChapterPages({
      protocol: catalog?.protocol,
      book,
      source,
      chapter: activeChapter,
      dataSaver: prefs.dataSaver,
      signal: controller.signal,
    })
      .then((resolvedPages) => {
        if (cancelled) return;
        prefetchedPagesRef.current.set(cacheKey, resolvedPages);
        setPages(resolvedPages);
        const startPage = !hasRestoredInitialPageRef.current
          ? clampComicPageIndex(pendingInitialPageRef.current, resolvedPages.length)
          : 0;
        hasRestoredInitialPageRef.current = true;
        setCurrentPageIndex(startPage);
        setPagesLoading(false);
        webtoonScrollRef.current?.scrollTo({ y: 0, animated: false });
      })
      .catch((err) => {
        if (cancelled || controller.signal.aborted) return;
        setPagesError(
          err instanceof Error && err.message.trim()
            ? err.message
            : '解析本话漫画图片失败，请点击重试。'
        );
        setPagesLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [visible, book, source, catalog?.protocol, activeChapter, prefs.dataSaver, pagesReloadTick]);

  // 3. Progressive prefetch: next 3 pages in current chapter + silent next-chapter pre-resolve at >=70%
  useEffect(() => {
    if (!visible || pages.length === 0) return;

    // Warm next 3 pages in current chapter on Web
    const nextUrls: string[] = [];
    for (let i = currentPageIndex + 1; i <= Math.min(pages.length - 1, currentPageIndex + 3); i += 1) {
      const src = pages[i]?.src;
      if (src) nextUrls.push(src);
    }
    if (nextUrls.length > 0) {
      warmWebImages(nextUrls);
    }

    // Pre-resolve next chapter silently when near the end
    if (
      book &&
      source &&
      hasNextChapter &&
      shouldPreloadNextChapter(currentPageIndex, pages.length)
    ) {
      const nextChapter = chapters[activeChapterIdx + 1];
      if (!nextChapter) return;
      const nextKey = `${nextChapter.id}::${prefs.dataSaver ? 'saver' : 'hd'}`;
      if (
        prefetchedPagesRef.current.has(nextKey) ||
        preloadingChapterKeysRef.current.has(nextKey)
      ) {
        return;
      }
      preloadingChapterKeysRef.current.add(nextKey);
      const controller = new AbortController();
      resolveOnlineComicChapterPages({
        protocol: catalog?.protocol,
        book,
        source,
        chapter: nextChapter,
        dataSaver: prefs.dataSaver,
        signal: controller.signal,
      })
        .then((nextPages) => {
          prefetchedPagesRef.current.set(nextKey, nextPages);
          const warmFirstTwo = nextPages
            .slice(0, 2)
            .map((p) => p.src)
            .filter((s): s is string => Boolean(s));
          warmWebImages(warmFirstTwo);
        })
        .catch(() => {
          // silent background prefetch never interrupts reading
        })
        .finally(() => {
          preloadingChapterKeysRef.current.delete(nextKey);
        });
      return () => {
        controller.abort();
      };
    }
    return undefined;
  }, [
    visible,
    book,
    source,
    catalog?.protocol,
    chapters,
    activeChapterIdx,
    hasNextChapter,
    currentPageIndex,
    pages,
    prefs.dataSaver,
  ]);

  // 4. Persist lightweight watch progress on page / chapter updates
  useEffect(() => {
    if (!visible || !activeChapter || pages.length === 0) return;
    const clampedPage = clampComicPageIndex(currentPageIndex, pages.length);
    const saveKey = `${activeChapter.id}:${clampedPage}:${pages.length}`;
    if (lastSavedKeyRef.current === saveKey) return;
    lastSavedKeyRef.current = saveKey;
    onSaveProgressRef.current?.({
      chapterId: activeChapter.id,
      chapterTitle: formatChapterName(activeChapter),
      chapterIndex: activeChapterIdx,
      pageIndex: clampedPage,
      totalPages: pages.length,
    });
  }, [visible, activeChapter, activeChapterIdx, currentPageIndex, pages.length]);

  const spreads = useMemo(
    () =>
      buildComicSpreads(pages, {
        mode: effectiveMode,
        direction: prefs.direction,
        coverAlone: true,
      }),
    [pages, effectiveMode, prefs.direction]
  );

  const currentSpreadIndex = useMemo(
    () => findSpreadIndexForPage(spreads, currentPageIndex),
    [spreads, currentPageIndex]
  );
  const currentSpread = spreads[currentSpreadIndex] ?? null;
  const isAtLastPage =
    effectiveMode === 'webtoon'
      ? pages.length > 0 && currentPageIndex >= pages.length - 1
      : spreads.length > 0 && currentSpreadIndex >= spreads.length - 1;

  const goToChapter = useCallback(
    (nextIdx: number) => {
      if (nextIdx < 0 || nextIdx >= chapters.length) return;
      hasRestoredInitialPageRef.current = true;
      pendingInitialPageRef.current = 0;
      setActiveChapterIdx(nextIdx);
      setCurrentPageIndex(0);
      setTocOpen(false);
    },
    [chapters.length]
  );

  const goToPage = useCallback(
    (targetPage: number) => {
      if (pages.length === 0) return;
      const clamped = clampComicPageIndex(targetPage, pages.length);
      setCurrentPageIndex(clamped);
      if (effectiveMode === 'webtoon') {
        const y = pagePositionsRef.current[clamped];
        if (typeof y === 'number') {
          webtoonScrollRef.current?.scrollTo({ y: Math.max(0, y), animated: true });
        }
      }
    },
    [pages.length, effectiveMode]
  );

  const stepPage = useCallback(
    (delta: 1 | -1) => {
      if (effectiveMode === 'webtoon') {
        goToPage(currentPageIndex + delta);
        return;
      }
      if (spreads.length === 0) return;
      const nextSpreadIdx = currentSpreadIndex + delta;
      if (nextSpreadIdx < 0) {
        if (hasPrevChapter) goToChapter(activeChapterIdx - 1);
        return;
      }
      if (nextSpreadIdx >= spreads.length) {
        if (hasNextChapter) goToChapter(activeChapterIdx + 1);
        return;
      }
      const nextPage = spreads[nextSpreadIdx]?.pageIndices[0];
      if (typeof nextPage === 'number') {
        setCurrentPageIndex(nextPage);
      }
    },
    [
      effectiveMode,
      goToPage,
      currentPageIndex,
      spreads,
      currentSpreadIndex,
      hasPrevChapter,
      hasNextChapter,
      goToChapter,
      activeChapterIdx,
    ]
  );

  // Web keyboard navigation (ArrowLeft / ArrowRight / Space / Escape)
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const win = globalThis as unknown as {
      addEventListener?: (t: string, fn: (e: KeyboardEvent) => void) => void;
      removeEventListener?: (t: string, fn: (e: KeyboardEvent) => void) => void;
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      if (tag === 'input' || tag === 'textarea' || target?.isContentEditable) return;

      if (event.key === 'Escape') {
        if (tocOpen) setTocOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else onClose();
        return;
      }

      if (tocOpen || settingsOpen) return;

      if (effectiveMode !== 'webtoon') {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          stepPage(prefs.direction === 'rtl' ? -1 : 1);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          stepPage(prefs.direction === 'rtl' ? 1 : -1);
        } else if (event.key === ' ') {
          event.preventDefault();
          stepPage(1);
        }
      }
    };
    win.addEventListener?.('keydown', handleKeyDown);
    return () => {
      win.removeEventListener?.('keydown', handleKeyDown);
    };
  }, [visible, tocOpen, settingsOpen, onClose, effectiveMode, prefs.direction, stepPage]);

  const handleWebtoonScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (pages.length === 0) return;
      const offsetY = event.nativeEvent.contentOffset.y;
      const layoutH = event.nativeEvent.layoutMeasurement.height;
      const probeY = offsetY + layoutH * 0.35;
      const positions = pagePositionsRef.current;
      let detected = 0;
      for (let i = 0; i < pages.length; i += 1) {
        const y = positions[i];
        if (typeof y === 'number' && y <= probeY) {
          detected = i;
        }
      }
      if (detected !== currentPageIndex) {
        setCurrentPageIndex(detected);
      }
    },
    [pages.length, currentPageIndex]
  );

  const handlePageMeasured = useCallback((pageIdx: number, ratio: number) => {
    // Update width/height hint for wide spread detection in paged/spread modes
    setPages((prev) => {
      const existing = prev[pageIdx];
      if (!existing || (existing.width && existing.height)) return prev;
      const next = [...prev];
      next[pageIdx] = { ...existing, width: Math.round(ratio * 1000), height: 1000 };
      return next;
    });
  }, []);

  const filteredTocChapters = useMemo(() => {
    const q = tocSearch.trim().toLowerCase();
    const list = chapters
      .map((ch, idx) => ({ chapter: ch, idx }))
      .filter(({ chapter }) => {
        if (!q) return true;
        return (
          chapter.title.toLowerCase().includes(q) ||
          (chapter.chapterNumber ?? '').toLowerCase().includes(q)
        );
      });
    return tocOrder === 'desc' ? list.reverse() : list;
  }, [chapters, tocSearch, tocOrder]);

  const topSafePad = Platform.OS === 'web' ? 0 : insets?.top ?? 0;
  const bottomSafePad = Platform.OS === 'web' ? 0 : insets?.bottom ?? 0;
  const webtoonEffectiveWidth =
    prefs.webtoonMaxWidth > 0 ? Math.min(width, prefs.webtoonMaxWidth) : width;

  const progressRatio =
    pages.length > 1 ? Math.max(0, Math.min(1, currentPageIndex / (pages.length - 1))) : pages.length === 1 ? 1 : 0;

  const renderChapterEndBar = () => {
    if (!activeChapter || pages.length === 0) return null;
    const prevCh = hasPrevChapter ? chapters[activeChapterIdx - 1] : null;
    const nextCh = hasNextChapter ? chapters[activeChapterIdx + 1] : null;
    return (
      <View
        style={[
          styles.endChapterBar,
          { backgroundColor: theme.panelBg, borderColor: theme.border },
        ]}
      >
        <Text style={[styles.endChapterHint, { color: theme.muted }]} numberOfLines={1}>
          已读完：{formatChapterName(activeChapter)}
        </Text>
        <View style={styles.endChapterBtnRow}>
          <Pressable
            onPress={() => hasPrevChapter && goToChapter(activeChapterIdx - 1)}
            disabled={!hasPrevChapter}
            accessibilityRole="button"
            accessibilityLabel={prevCh ? `上一话：${formatChapterName(prevCh)}` : '已是第一话'}
            style={({ pressed }) => [
              styles.endChapterSecondaryBtn,
              { borderColor: theme.border },
              !hasPrevChapter && { opacity: 0.4 },
              pressed && hasPrevChapter && { opacity: 0.75 },
            ]}
          >
            <BackIcon size={14} color={theme.ink} strokeWidth={2.1} />
            <Text style={[styles.endChapterSecondaryText, { color: theme.ink }]} numberOfLines={1}>
              {prevCh ? '上一话' : '已是首话'}
            </Text>
          </Pressable>

          {nextCh ? (
            <Pressable
              onPress={() => goToChapter(activeChapterIdx + 1)}
              accessibilityRole="button"
              accessibilityLabel={`继续下一话：${formatChapterName(nextCh)}`}
              style={({ pressed }) => [
                styles.endChapterPrimaryBtn,
                { backgroundColor: theme.accent },
                pressed && { opacity: 0.84 },
              ]}
            >
              <Text style={styles.endChapterPrimaryText} numberOfLines={1}>
                继续下一话：{formatChapterName(nextCh)}
              </Text>
              <ChevronIcon size={14} color="#FFFFFF" strokeWidth={2.2} />
            </Pressable>
          ) : hasMoreChapters ? (
            <Pressable
              onPress={() => {
                void handleLoadMoreChapters();
              }}
              disabled={loadingMoreChapters}
              accessibilityRole="button"
              accessibilityLabel="加载更多后续章节"
              style={({ pressed }) => [
                styles.endChapterPrimaryBtn,
                { backgroundColor: theme.accent },
                pressed && { opacity: 0.84 },
              ]}
            >
              <Text style={styles.endChapterPrimaryText}>
                {loadingMoreChapters ? '加载中…' : '加载更多章节'}
              </Text>
            </Pressable>
          ) : (
            <View style={[styles.endChapterDonePill, { borderColor: theme.border }]}>
              <Text style={[styles.endChapterDoneText, { color: theme.muted }]}>
                已是最新一话
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  };

  return (
    <Modal
      visible={visible && Boolean(book)}
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      {book ? (
        <View
          testID={testID}
          style={[styles.readerRoot, { backgroundColor: theme.bg }]}
        >
          {/* Main Reading Canvas */}
          {chaptersLoading ? (
            <View style={styles.centerStatus}>
              <ActivityIndicator size="large" color={theme.accent} />
              <Text style={[styles.statusTitle, { color: theme.ink }]}>正在连接在线漫画目录…</Text>
              <Text style={[styles.statusSub, { color: theme.muted }]}>
                即点即看 · 按需流式加载，无需下载整本
              </Text>
            </View>
          ) : chaptersError ? (
            <View style={styles.centerStatus}>
              <Text style={[styles.statusTitle, { color: theme.ink }]}>章节目录加载失败</Text>
              <Text style={[styles.statusSub, { color: theme.muted }]}>{chaptersError}</Text>
              <Pressable
                onPress={() => setChaptersReloadTick((n) => n + 1)}
                accessibilityRole="button"
                style={[styles.retryBigBtn, { backgroundColor: theme.accent }]}
              >
                <RefreshIcon size={15} color="#FFFFFF" strokeWidth={2.2} />
                <Text style={styles.retryBigBtnText}>重新加载目录</Text>
              </Pressable>
            </View>
          ) : chapters.length === 0 ? (
            <View style={styles.centerStatus}>
              <Text style={[styles.statusTitle, { color: theme.ink }]}>暂无可在线试读章节</Text>
              <Text style={[styles.statusSub, { color: theme.muted }]}>
                当前漫源未返回有效章节列表，可尝试切换其他漫源。
              </Text>
            </View>
          ) : pagesLoading ? (
            <View style={styles.centerStatus}>
              <ActivityIndicator size="large" color={theme.accent} />
              <Text style={[styles.statusTitle, { color: theme.ink }]}>
                正在加载 {formatChapterName(activeChapter)}…
              </Text>
              <Text style={[styles.statusSub, { color: theme.muted }]}>
                仅按需拉取本话图片 · 几乎不占本机空间
              </Text>
            </View>
          ) : pagesError ? (
            <View style={styles.centerStatus}>
              <Text style={[styles.statusTitle, { color: theme.ink }]}>本话图片解析失败</Text>
              <Text style={[styles.statusSub, { color: theme.muted }]}>{pagesError}</Text>
              <Pressable
                onPress={() => setPagesReloadTick((n) => n + 1)}
                accessibilityRole="button"
                style={[styles.retryBigBtn, { backgroundColor: theme.accent }]}
              >
                <RefreshIcon size={15} color="#FFFFFF" strokeWidth={2.2} />
                <Text style={styles.retryBigBtnText}>重试本话</Text>
              </Pressable>
            </View>
          ) : effectiveMode === 'webtoon' ? (
            /* Webtoon Vertical Seamless Strip */
            <ScrollView
              ref={webtoonScrollRef}
              style={styles.canvasFlex}
              contentContainerStyle={[
                styles.webtoonScrollContent,
                {
                  paddingTop: topSafePad + 58,
                  paddingBottom: bottomSafePad + 96,
                },
              ]}
              onScroll={handleWebtoonScroll}
              scrollEventThrottle={120}
              showsVerticalScrollIndicator={false}
            >
              <View
                onLayout={(ev: LayoutChangeEvent) =>
                  setWebtoonContainerWidth(Math.round(ev.nativeEvent.layout.width))
                }
                style={[
                  styles.webtoonStripColumn,
                  {
                    width: '100%',
                    maxWidth: prefs.webtoonMaxWidth > 0 ? prefs.webtoonMaxWidth : undefined,
                  },
                ]}
              >
                {pages.map((page, idx) => (
                  <View
                    key={`${activeChapter?.id ?? 'ch'}-p-${idx}`}
                    onLayout={(ev: LayoutChangeEvent) => {
                      pagePositionsRef.current[idx] = ev.nativeEvent.layout.y;
                    }}
                    style={styles.webtoonPageWrap}
                  >
                    <ComicStreamPageImage
                      page={page}
                      pageNumber={idx + 1}
                      variant="webtoon"
                      theme={theme}
                      viewportHeight={height}
                      containerWidth={webtoonContainerWidth || webtoonEffectiveWidth}
                      onImageMeasured={handlePageMeasured}
                    />
                  </View>
                ))}

                {/* Center tap zone helper at bottom + seamless next-chapter bar */}
                {renderChapterEndBar()}
              </View>
            </ScrollView>
          ) : (
            /* Paged (Single) or Wide Spread Stage */
            <View
              style={[
                styles.pagedStageRoot,
                {
                  paddingTop: topSafePad + 54,
                  paddingBottom: bottomSafePad + 76,
                },
              ]}
            >
              <View style={styles.pagedImagesRow}>
                {currentSpread?.displayOrderIndices.map((pageIdx) => {
                  const page = pages[pageIdx];
                  if (!page) return null;
                  return (
                    <View
                      key={`${activeChapter?.id ?? 'ch'}-sp-${pageIdx}`}
                      style={[
                        styles.pagedSpreadCell,
                        currentSpread.displayOrderIndices.length > 1 && styles.pagedSpreadHalf,
                      ]}
                    >
                      <ComicStreamPageImage
                        page={page}
                        pageNumber={pageIdx + 1}
                        variant="paged"
                        theme={theme}
                        viewportHeight={height}
                        containerWidth={width}
                        onImageMeasured={handlePageMeasured}
                      />
                    </View>
                  );
                })}
              </View>

              {/* Non-nested side tap zones for fast page turns (keeps error retry buttons accessible above) */}
              <View pointerEvents="box-none" style={styles.pagedTapOverlay}>
                <Pressable
                  onPress={() => stepPage(prefs.direction === 'rtl' ? 1 : -1)}
                  accessibilityRole="button"
                  accessibilityLabel={prefs.direction === 'rtl' ? '下一页' : '上一页'}
                  style={styles.pagedTapEdge}
                />
                <Pressable
                  onPress={() => {
                    setSettingsOpen(false);
                    setChromeVisible((prev) => !prev);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={chromeVisible ? '隐藏工具栏' : '显示工具栏'}
                  style={styles.pagedTapCenter}
                />
                <Pressable
                  onPress={() => stepPage(prefs.direction === 'rtl' ? -1 : 1)}
                  accessibilityRole="button"
                  accessibilityLabel={prefs.direction === 'rtl' ? '上一页' : '下一页'}
                  style={styles.pagedTapEdge}
                />
              </View>

              {isAtLastPage ? (
                <View style={styles.pagedEndBarFloat}>{renderChapterEndBar()}</View>
              ) : null}
            </View>
          )}

          {/* Subtle Floating Chrome Toggle Pill (always accessible in Webtoon mode when chrome hidden) */}
          {!chromeVisible ? (
            <Pressable
              onPress={() => setChromeVisible(true)}
              accessibilityRole="button"
              accessibilityLabel="呼出阅读工具栏"
              style={[
                styles.floatingPillToggle,
                {
                  top: topSafePad + 12,
                  backgroundColor: theme.chromeBg,
                  borderColor: theme.border,
                },
              ]}
            >
              <Text style={[styles.floatingPillText, { color: theme.ink }]}>
                {pages.length > 0 ? `${currentPageIndex + 1} / ${pages.length}` : '菜单'}
              </Text>
            </Pressable>
          ) : null}

          {/* Floating Top Chrome */}
          {chromeVisible ? (
            <View
              style={[
                styles.topChrome,
                {
                  paddingTop: topSafePad + 8,
                  backgroundColor: theme.chromeBg,
                  borderBottomColor: theme.border,
                },
                Platform.OS === 'web'
                  ? ({ backdropFilter: 'blur(10px)' } as unknown as ViewStyle)
                  : null,
              ]}
            >
              <Pressable
                onPress={onClose}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="退出在线漫画阅读"
                style={({ pressed }) => [
                  styles.chromeIconBtn,
                  { borderColor: theme.border },
                  pressed && { opacity: 0.72 },
                ]}
              >
                <BackIcon size={18} color={theme.ink} strokeWidth={2.2} />
              </Pressable>

              <Pressable
                onPress={() => setChromeVisible(false)}
                accessibilityRole="button"
                accessibilityLabel="点击隐藏工具栏"
                style={styles.topCenterCopy}
              >
                <Text style={[styles.topBookTitle, { color: theme.ink }]} numberOfLines={1}>
                  {book.title}
                </Text>
                <Text style={[styles.topChapterSub, { color: theme.muted }]} numberOfLines={1}>
                  {activeChapter ? formatChapterName(activeChapter) : '加载中…'}
                  {pages.length > 0 ? ` · 第 ${currentPageIndex + 1} / ${pages.length} 页` : ''}
                </Text>
              </Pressable>

              <View style={styles.topRightActions}>
                {onToggleFollow ? (
                  <Pressable
                    onPress={onToggleFollow}
                    accessibilityRole="button"
                    accessibilityState={{ selected: followed }}
                    accessibilityLabel={followed ? '已追漫，点击取消' : '加入追漫'}
                    style={({ pressed }) => [
                      styles.followBtn,
                      followed
                        ? { backgroundColor: theme.accentSoft, borderColor: theme.accent }
                        : { backgroundColor: theme.accent, borderColor: theme.accent },
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    {followed ? (
                      <CheckIcon size={12} color={theme.accent} strokeWidth={2.5} />
                    ) : (
                      <PlusIcon size={12} color="#FFFFFF" strokeWidth={2.5} />
                    )}
                    <Text
                      style={[
                        styles.followBtnText,
                        { color: followed ? theme.accent : '#FFFFFF' },
                      ]}
                    >
                      {followed ? '已追漫' : '追漫'}
                    </Text>
                  </Pressable>
                ) : null}

                <Pressable
                  onPress={() => {
                    setSettingsOpen(false);
                    setTocOpen(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="打开漫画章节目录"
                  style={({ pressed }) => [
                    styles.chromeIconBtn,
                    { borderColor: theme.border },
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <TocListIcon size={16} color={theme.ink} />
                </Pressable>

                <Pressable
                  onPress={() => {
                    setTocOpen(false);
                    setSettingsOpen((prev) => !prev);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="打开阅读设置"
                  style={({ pressed }) => [
                    styles.chromeIconBtn,
                    { borderColor: settingsOpen ? theme.accent : theme.border },
                    settingsOpen && { backgroundColor: theme.accentSoft },
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <SettingsIcon
                    size={16}
                    color={settingsOpen ? theme.accent : theme.ink}
                    strokeWidth={1.9}
                  />
                </Pressable>
              </View>
            </View>
          ) : null}

          {/* Settings Floating Popover */}
          {chromeVisible && settingsOpen ? (
            <View
              style={[
                styles.settingsPopover,
                {
                  top: topSafePad + 60,
                  backgroundColor: theme.panelBg,
                  borderColor: theme.border,
                },
              ]}
            >
              <View style={styles.settingsHeader}>
                <Text style={[styles.settingsHeading, { color: theme.ink }]}>阅读排版设置</Text>
                <Pressable
                  onPress={() => setSettingsOpen(false)}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="关闭设置"
                >
                  <CloseIcon size={15} color={theme.muted} />
                </Pressable>
              </View>

              {/* Reading Mode */}
              <View style={styles.settingsGroup}>
                <Text style={[styles.settingsLabel, { color: theme.muted }]}>阅读模式</Text>
                <View style={styles.settingsChipRow}>
                  {[
                    {
                      key: 'webtoon',
                      label: '条漫竖滑',
                      active: prefs.mode === 'webtoon',
                      onPress: () => updatePrefs({ mode: 'webtoon' }),
                    },
                    {
                      key: 'rtl',
                      label: '日漫单页 RTL',
                      active: prefs.mode === 'single' && prefs.direction === 'rtl',
                      onPress: () => updatePrefs({ mode: 'single', direction: 'rtl' }),
                    },
                    {
                      key: 'ltr',
                      label: '单页 LTR',
                      active: prefs.mode === 'single' && prefs.direction === 'ltr',
                      onPress: () => updatePrefs({ mode: 'single', direction: 'ltr' }),
                    },
                    ...(isWide
                      ? [
                          {
                            key: 'spread',
                            label: '双页对开',
                            active: prefs.mode === 'spread',
                            onPress: () => updatePrefs({ mode: 'spread' }),
                          },
                        ]
                      : []),
                  ].map((opt) => (
                    <Pressable
                      key={opt.key}
                      onPress={opt.onPress}
                      accessibilityRole="button"
                      accessibilityState={{ selected: opt.active }}
                      style={[
                        styles.settingChip,
                        { borderColor: theme.border },
                        opt.active && {
                          backgroundColor: theme.accent,
                          borderColor: theme.accent,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.settingChipText,
                          { color: opt.active ? '#FFFFFF' : theme.ink },
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              {/* Canvas Theme */}
              <View style={styles.settingsGroup}>
                <Text style={[styles.settingsLabel, { color: theme.muted }]}>画布背景</Text>
                <View style={styles.settingsChipRow}>
                  {(['dark', 'gray', 'paper'] as const).map((key) => {
                    const active = prefs.canvasTheme === key;
                    return (
                      <Pressable
                        key={key}
                        onPress={() => updatePrefs({ canvasTheme: key })}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={[
                          styles.settingChip,
                          { borderColor: theme.border },
                          active && {
                            backgroundColor: theme.accent,
                            borderColor: theme.accent,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.settingChipText,
                            { color: active ? '#FFFFFF' : theme.ink },
                          ]}
                        >
                          {CANVAS_THEMES[key].label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Webtoon Width */}
              {effectiveMode === 'webtoon' ? (
                <View style={styles.settingsGroup}>
                  <Text style={[styles.settingsLabel, { color: theme.muted }]}>条漫版宽</Text>
                  <View style={styles.settingsChipRow}>
                    {WEBTOON_WIDTH_PRESETS.map((preset) => {
                      const active = prefs.webtoonMaxWidth === preset.value;
                      return (
                        <Pressable
                          key={preset.label}
                          onPress={() => updatePrefs({ webtoonMaxWidth: preset.value })}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          style={[
                            styles.settingChip,
                            { borderColor: theme.border },
                            active && {
                              backgroundColor: theme.accent,
                              borderColor: theme.accent,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.settingChipText,
                              { color: active ? '#FFFFFF' : theme.ink },
                            ]}
                          >
                            {preset.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Quality / Data Saver */}
              <View style={styles.settingsGroup}>
                <Text style={[styles.settingsLabel, { color: theme.muted }]}>图片画质</Text>
                <View style={styles.settingsChipRow}>
                  <Pressable
                    onPress={() => updatePrefs({ dataSaver: false })}
                    accessibilityRole="button"
                    accessibilityState={{ selected: !prefs.dataSaver }}
                    style={[
                      styles.settingChip,
                      { borderColor: theme.border },
                      !prefs.dataSaver && {
                        backgroundColor: theme.accent,
                        borderColor: theme.accent,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.settingChipText,
                        { color: !prefs.dataSaver ? '#FFFFFF' : theme.ink },
                      ]}
                    >
                      高清原图
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => updatePrefs({ dataSaver: true })}
                    accessibilityRole="button"
                    accessibilityState={{ selected: prefs.dataSaver }}
                    style={[
                      styles.settingChip,
                      { borderColor: theme.border },
                      prefs.dataSaver && {
                        backgroundColor: theme.accent,
                        borderColor: theme.accent,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.settingChipText,
                        { color: prefs.dataSaver ? '#FFFFFF' : theme.ink },
                      ]}
                    >
                      省流模式
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          ) : null}

          {/* Floating Bottom Chrome */}
          {chromeVisible ? (
            <View
              style={[
                styles.bottomChrome,
                {
                  paddingBottom: bottomSafePad + 10,
                  backgroundColor: theme.chromeBg,
                  borderTopColor: theme.border,
                },
                Platform.OS === 'web'
                  ? ({ backdropFilter: 'blur(10px)' } as unknown as ViewStyle)
                  : null,
              ]}
            >
              <Pressable
                onPress={() => hasPrevChapter && goToChapter(activeChapterIdx - 1)}
                disabled={!hasPrevChapter}
                accessibilityRole="button"
                accessibilityLabel="上一话"
                style={({ pressed }) => [
                  styles.bottomNavBtn,
                  !hasPrevChapter && { opacity: 0.36 },
                  pressed && hasPrevChapter && { opacity: 0.72 },
                ]}
              >
                <BackIcon size={14} color={theme.ink} strokeWidth={2.2} />
                <Text style={[styles.bottomNavText, { color: theme.ink }]}>上一话</Text>
              </Pressable>

              {/* Page Scrub Track + Prev/Next Page Controls */}
              <View style={styles.scrubArea}>
                <Pressable
                  onPress={() => stepPage(-1)}
                  disabled={pages.length <= 1 || currentPageIndex <= 0}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="上一页"
                  style={({ pressed }) => [
                    styles.pageStepBtn,
                    { borderColor: theme.border },
                    (pages.length <= 1 || currentPageIndex <= 0) && { opacity: 0.35 },
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <Text style={[styles.pageStepText, { color: theme.ink }]}>-</Text>
                </Pressable>

                <Pressable
                  onLayout={(ev: LayoutChangeEvent) =>
                    setScrubWidth(ev.nativeEvent.layout.width)
                  }
                  onPress={(ev) => {
                    if (scrubWidth <= 0 || pages.length <= 1) return;
                    const locationX = ev.nativeEvent.locationX;
                    const ratio = Math.max(0, Math.min(1, locationX / scrubWidth));
                    goToPage(Math.round(ratio * (pages.length - 1)));
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="点击进度条跳转页码"
                  style={styles.scrubTrackHit}
                >
                  <View style={[styles.scrubTrackBg, { backgroundColor: theme.border }]}>
                    <View
                      style={[
                        styles.scrubTrackFill,
                        {
                          width: `${Math.round(progressRatio * 100)}%`,
                          backgroundColor: theme.accent,
                        },
                      ]}
                    />
                  </View>
                </Pressable>

                <Text style={[styles.pageCounterText, { color: theme.muted }]}>
                  {pages.length > 0 ? `${currentPageIndex + 1}/${pages.length}` : '0/0'}
                </Text>

                <Pressable
                  onPress={() => stepPage(1)}
                  disabled={pages.length <= 1 || currentPageIndex >= pages.length - 1}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="下一页"
                  style={({ pressed }) => [
                    styles.pageStepBtn,
                    { borderColor: theme.border },
                    (pages.length <= 1 || currentPageIndex >= pages.length - 1) && {
                      opacity: 0.35,
                    },
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <Text style={[styles.pageStepText, { color: theme.ink }]}>+</Text>
                </Pressable>
              </View>

              <Pressable
                onPress={() => hasNextChapter && goToChapter(activeChapterIdx + 1)}
                disabled={!hasNextChapter}
                accessibilityRole="button"
                accessibilityLabel="下一话"
                style={({ pressed }) => [
                  styles.bottomNavBtn,
                  !hasNextChapter && { opacity: 0.36 },
                  pressed && hasNextChapter && { opacity: 0.72 },
                ]}
              >
                <Text style={[styles.bottomNavText, { color: theme.ink }]}>下一话</Text>
                <ChevronIcon size={14} color={theme.ink} strokeWidth={2.2} />
              </Pressable>
            </View>
          ) : null}

          {/* TOC Drawer Overlay */}
          {tocOpen ? (
            <View style={styles.tocOverlay}>
              <Pressable
                onPress={() => setTocOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="关闭章节目录"
                style={StyleSheet.absoluteFill}
              />
              <View
                style={[
                  styles.tocDrawer,
                  {
                    paddingTop: topSafePad + 14,
                    paddingBottom: bottomSafePad + 16,
                    backgroundColor: theme.panelBg,
                    borderLeftColor: theme.border,
                  },
                ]}
              >
                <View style={styles.tocHeader}>
                  <View style={styles.tocTitleWrap}>
                    <Text style={[styles.tocTitle, { color: theme.ink }]}>章节目录</Text>
                    <Text style={[styles.tocCount, { color: theme.muted }]}>
                      已加载 {chapters.length}
                      {totalChaptersCount > chapters.length ? ` / 共 ${totalChaptersCount} 话` : ' 话'}
                    </Text>
                  </View>

                  <View style={styles.tocHeaderBtns}>
                    <Pressable
                      onPress={() => setTocOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                      accessibilityRole="button"
                      accessibilityLabel={tocOrder === 'asc' ? '切换倒序' : '切换正序'}
                      style={[styles.tocMiniBtn, { borderColor: theme.border }]}
                    >
                      <SortIcon order={tocOrder} color={theme.ink} />
                      <Text style={[styles.tocMiniBtnText, { color: theme.ink }]}>
                        {tocOrder === 'asc' ? '正序' : '倒序'}
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => setTocOpen(false)}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityLabel="关闭目录"
                      style={[styles.tocCloseBtn, { borderColor: theme.border }]}
                    >
                      <CloseIcon size={15} color={theme.ink} />
                    </Pressable>
                  </View>
                </View>

                <View style={[styles.tocSearchBox, { borderColor: theme.border }]}>
                  <SearchIcon size={14} color={theme.muted} strokeWidth={2} />
                  <TextInput
                    value={tocSearch}
                    onChangeText={setTocSearch}
                    placeholder="搜索话数或章节标题…"
                    placeholderTextColor={theme.muted}
                    style={[styles.tocSearchInput, { color: theme.ink }]}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  {tocSearch.length > 0 ? (
                    <Pressable onPress={() => setTocSearch('')} hitSlop={6} accessibilityRole="button">
                      <Text style={[styles.tocClearText, { color: theme.muted }]}>清空</Text>
                    </Pressable>
                  ) : null}
                </View>

                <ScrollView
                  style={styles.tocList}
                  contentContainerStyle={styles.tocListContent}
                  showsVerticalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                >
                  {filteredTocChapters.map(({ chapter, idx }) => {
                    const isCurrent = idx === activeChapterIdx;
                    return (
                      <Pressable
                        key={`${chapter.id}-${idx}`}
                        onPress={() => goToChapter(idx)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isCurrent }}
                        style={({ pressed }) => [
                          styles.tocRow,
                          { borderBottomColor: theme.border },
                          isCurrent && { backgroundColor: theme.accentSoft },
                          pressed && { opacity: 0.76 },
                        ]}
                      >
                        <Text
                          style={[
                            styles.tocRowTitle,
                            { color: isCurrent ? theme.accent : theme.ink },
                            isCurrent && { fontWeight: '700' },
                          ]}
                          numberOfLines={1}
                        >
                          {formatChapterName(chapter)}
                        </Text>
                        {typeof chapter.pagesCount === 'number' && chapter.pagesCount > 0 ? (
                          <Text style={[styles.tocRowMeta, { color: theme.muted }]}>
                            {chapter.pagesCount}P
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}

                  {hasMoreChapters ? (
                    <Pressable
                      onPress={() => {
                        void handleLoadMoreChapters();
                      }}
                      disabled={loadingMoreChapters}
                      accessibilityRole="button"
                      accessibilityLabel="加载更多章节"
                      style={({ pressed }) => [
                        styles.loadMoreChaptersBtn,
                        { borderColor: theme.border },
                        pressed && { opacity: 0.75 },
                      ]}
                    >
                      {loadingMoreChapters ? (
                        <ActivityIndicator size="small" color={theme.accent} />
                      ) : (
                        <Text style={[styles.loadMoreChaptersText, { color: theme.accent }]}>
                          加载更多章节（已载 {chapters.length} / {totalChaptersCount}）
                        </Text>
                      )}
                    </Pressable>
                  ) : null}
                </ScrollView>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  readerRoot: {
    flex: 1,
    position: 'relative',
  },
  canvasFlex: {
    flex: 1,
  },
  centerStatus: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 10,
  },
  statusTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    textAlign: 'center',
  },
  statusSub: {
    fontSize: 12.5,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 340,
  },
  retryBigBtn: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  retryBigBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },

  // Webtoon Vertical Strip
  webtoonScrollContent: {
    alignItems: 'center',
    flexGrow: 1,
  },
  webtoonStripColumn: {
    alignItems: 'stretch',
  },
  webtoonPageWrap: {
    width: '100%',
  },
  webtoonPageBox: {
    width: '100%',
    position: 'relative',
  },
  webtoonSkeleton: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },

  // Paged / Spread Stage
  pagedStageRoot: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
    paddingHorizontal: 10,
  },
  pagedImagesRow: {
    flex: 1,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pagedSpreadCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 0,
  },
  pagedSpreadHalf: {
    maxWidth: '50%',
  },
  pagedImageSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    position: 'relative',
  },
  pagedTapOverlay: {
    ...StyleSheet.absoluteFill,
    flexDirection: 'row',
    zIndex: 5,
  },
  pagedTapEdge: {
    flex: 28,
  },
  pagedTapCenter: {
    flex: 44,
  },
  pagedEndBarFloat: {
    width: '100%',
    maxWidth: 680,
    zIndex: 10,
    marginTop: 8,
  },

  // Page loading & error
  pageLoadingOverlay: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 20,
  },
  pageNumHint: {
    fontSize: 12,
    fontWeight: '600',
  },
  pageErrorCard: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 24,
    borderWidth: 1,
    borderRadius: 12,
    marginVertical: 6,
    zIndex: 12,
  },
  pageErrorTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  pageErrorSub: {
    fontSize: 12,
    textAlign: 'center',
  },
  pageRetryBtn: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  pageRetryBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },

  // End-of-chapter Banner
  endChapterBar: {
    marginHorizontal: 14,
    marginTop: 22,
    marginBottom: 12,
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  endChapterHint: {
    fontSize: 12,
    fontWeight: '600',
  },
  endChapterBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  endChapterSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 9,
    flexShrink: 0,
  },
  endChapterSecondaryText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  endChapterPrimaryBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 15,
    paddingVertical: 9.5,
  },
  endChapterPrimaryText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  endChapterDonePill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    paddingVertical: 9,
  },
  endChapterDoneText: {
    fontSize: 12.5,
    fontWeight: '600',
  },

  // Floating Top & Bottom Chrome
  floatingPillToggle: {
    position: 'absolute',
    right: 14,
    zIndex: 25,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5.5,
  },
  floatingPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  topChrome: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingBottom: 9,
    borderBottomWidth: 1,
  },
  chromeIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  topCenterCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  topBookTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  topChapterSub: {
    fontSize: 11.5,
    fontWeight: '500',
  },
  topRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 0,
  },
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  followBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
  },

  // Settings Popover
  settingsPopover: {
    position: 'absolute',
    right: 12,
    zIndex: 30,
    width: 300,
    maxWidth: '92%',
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  settingsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  settingsHeading: {
    fontSize: 14,
    fontWeight: '700',
  },
  settingsGroup: {
    gap: 7,
  },
  settingsLabel: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  settingsChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
  },
  settingChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  settingChipText: {
    fontSize: 12,
    fontWeight: '600',
  },

  // Bottom Chrome
  bottomChrome: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  bottomNavBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 6,
    flexShrink: 0,
  },
  bottomNavText: {
    fontSize: 12,
    fontWeight: '600',
  },
  scrubArea: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pageStepBtn: {
    width: 26,
    height: 26,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pageStepText: {
    fontSize: 14,
    fontWeight: '700',
    lineHeight: 16,
  },
  scrubTrackHit: {
    flex: 1,
    minWidth: 40,
    paddingVertical: 10,
    justifyContent: 'center',
  },
  scrubTrackBg: {
    height: 4,
    borderRadius: 999,
    overflow: 'hidden',
  },
  scrubTrackFill: {
    height: '100%',
    borderRadius: 999,
  },
  pageCounterText: {
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    minWidth: 40,
    textAlign: 'center',
    flexShrink: 0,
  },

  // TOC Drawer Overlay
  tocOverlay: {
    ...StyleSheet.absoluteFill,
    zIndex: 40,
    backgroundColor: 'rgba(0, 0, 0, 0.56)',
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  tocDrawer: {
    width: 330,
    maxWidth: '86%',
    height: '100%',
    borderLeftWidth: 1,
    paddingHorizontal: 14,
    gap: 12,
  },
  tocHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  tocTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  tocTitle: {
    fontSize: 15.5,
    fontWeight: '700',
  },
  tocCount: {
    fontSize: 11.5,
  },
  tocHeaderBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tocMiniBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  tocMiniBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  tocCloseBtn: {
    width: 30,
    height: 30,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tocSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  tocSearchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    padding: 0,
  },
  tocClearText: {
    fontSize: 11.5,
    fontWeight: '600',
  },
  tocList: {
    flex: 1,
  },
  tocListContent: {
    paddingBottom: 20,
  },
  tocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 11,
    borderRadius: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tocRowTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    fontWeight: '500',
  },
  tocRowMeta: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  loadMoreChaptersBtn: {
    marginTop: 12,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreChaptersText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
});
