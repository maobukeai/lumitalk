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
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceConfig,
} from '../../domain/types';
import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';
import {
  DesktopFloatingTitlebar,
  DesktopWindowButtons,
} from '../DesktopWindowControls';
import { decodeManwaImage } from '../../infrastructure/bookSource/manwaImageDecoder';
import {
  detectComicPreviewProtocol,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
  type ComicChapterPreviewResult,
  type ComicPreviewChapter,
} from '../../infrastructure/bookSource/comicPreviewClient';
import {
  BackIcon,
  CheckIcon,
  ChevronIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
} from '../Icons';
import {
  FrostedBlurTarget,
  FrostedBlurTargetContext,
  FrostedGlassBackdrop,
} from '../FrostedGlassBackdrop';
import { useResponsiveLayout } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { ComicPageNavigator } from './ComicPageNavigator';
import {
  buildComicSpreads,
  clampComicPageIndex,
  findSpreadIndexForPage,
  getComicImageHeaders,
  resolveComicImageUrlForWeb,
  resolveRecommendedComicPrefs,
  shouldPreloadNextChapter,
  type ComicCanvasTheme,
  type ComicPageRef,
  type ComicReadingDirection,
  type ComicReadingMode,
} from './comicManifest';
import {
  buildTocRangeBuckets,
  clampComicBrightness,
  clampComicEyeCare,
  COMIC_ATMOSPHERE_PRESETS,
  computeComicDimmerOpacity,
  computeComicEyeCareOpacity,
  formatClockHHMM,
  FROSTED_GLASS_GRAIN_DATA_URI,
  FROSTED_GLASS_SHARED_CSS,
  FROSTED_GLASS_THEMES,
  getFrostedSurfaceStyle,
  type ComicAtmospherePresetKey,
  type FrostedGlassTokens,
} from './frostedGlass';

const COMIC_READER_PREFS_KEY_V1 = 'lumitalk.onlineComic.prefs.v1';
const COMIC_READER_PREFS_KEY = 'lumitalk.onlineComic.prefs.v2';
const ONLINE_COMIC_CSS_ID = 'lumitalk-online-comic-frosted-css';
const VISIBLE_IMAGE_TIMEOUT_MS = 15_000;
const NATIVE_STRIP_PAGES_BEFORE = 1;
const NATIVE_STRIP_PAGES_AFTER = 3;
let nativeDataSaverPreference: boolean | undefined;

interface OnlineComicPrefs {
  mode: ComicReadingMode;
  direction: ComicReadingDirection;
  canvasTheme: ComicCanvasTheme;
  webtoonMaxWidth: number;
  dataSaver: boolean;
  brightness: number;
  eyeCare: number;
  autoNextChapter: boolean;
  showCornerHud: boolean;
}

interface OnlineComicTheme {
  label: string;
  bg: string;
  chromeBg: string;
  panelBg: string;
  ink: string;
  muted: string;
  border: string;
  accent: string;
  accentSoft: string;
  glass: FrostedGlassTokens;
}

function buildCanvasTheme(key: ComicCanvasTheme): OnlineComicTheme {
  const glass = FROSTED_GLASS_THEMES[key];
  return {
    label: glass.label,
    bg: glass.canvas,
    chromeBg: glass.glassBarFallback,
    panelBg: glass.glassDrawerFallback,
    ink: glass.ink,
    muted: glass.muted,
    border: glass.border,
    accent: glass.accent,
    accentSoft: glass.accentSoft,
    glass,
  };
}

const CANVAS_THEMES: Record<ComicCanvasTheme, OnlineComicTheme> = {
  paper: buildCanvasTheme('paper'),
  gray: buildCanvasTheme('gray'),
  dark: buildCanvasTheme('dark'),
};

const WEBTOON_WIDTH_PRESETS = [
  { key: 'compact', label: '紧凑', value: 720, boxWidth: 10 },
  { key: 'comfort', label: '适中', value: 860, boxWidth: 15 },
  { key: 'full', label: '铺满', value: 0, boxWidth: 20 },
] as const;

const AUTO_SCROLL_SPEEDS = [
  { label: '慢速', value: 0.6 },
  { label: '适中', value: 1.3 },
  { label: '快速', value: 2.4 },
] as const;

function ensureOnlineComicCss(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return;
  let tag = document.getElementById(ONLINE_COMIC_CSS_ID) as HTMLStyleElement | null;
  if (!tag) {
    tag = document.createElement('style');
    tag.id = ONLINE_COMIC_CSS_ID;
    document.head.appendChild(tag);
  }
  tag.textContent = FROSTED_GLASS_SHARED_CSS;
}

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
  initialChapterId?: string;
  initialChapterPreview?: ComicChapterPreviewResult;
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

function AutoScrollMouseIcon({ size = 19, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect x="7" y="3" width="10" height="14" rx="5" stroke={color} strokeWidth={1.9} />
      <Path d="M12 7v3M9 19l3 2.5L15 19" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function SunGlyphIcon({ size = 18, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Circle cx="12" cy="12" r="4" stroke={color} strokeWidth={1.9} />
      <Path d="M12 2.5v2M12 19.5v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2.5 12h2M19.5 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

function MoonGlyphIcon({ size = 16, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function ShieldGlyphIcon({ size = 16, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function SlidersGlyphIcon({ size = 19, color }: { size?: number; color: string }): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1.5 14h5M9.5 8h5M17.5 16h5" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function ModeWebtoonIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x="6" y="2.5" width="12" height="7" rx="1.5" stroke={color} strokeWidth={1.75} />
      <Rect x="6" y="11.5" width="12" height="7" rx="1.5" stroke={color} strokeWidth={1.75} />
      <Path d="M12 20v2m-2-1 2 1.5 2-1.5" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function ModeRtlIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x="4" y="3.5" width="16" height="17" rx="2" stroke={color} strokeWidth={1.75} />
      <Path d="M15 12H9m0 0 2.5-2.5M9 12l2.5 2.5" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function ModeLtrIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x="4" y="3.5" width="16" height="17" rx="2" stroke={color} strokeWidth={1.75} />
      <Path d="M9 12h6m0 0-2.5-2.5M15 12l-2.5 2.5" stroke={color} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function ModeSpreadIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
      <Rect x="2.5" y="4" width="8.5" height="16" rx="1.5" stroke={color} strokeWidth={1.75} />
      <Rect x="13" y="4" width="8.5" height="16" rx="1.5" stroke={color} strokeWidth={1.75} />
    </Svg>
  );
}

function PauseGlyphIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Rect x="6" y="5" width="4" height="14" rx="1" fill={color} />
      <Rect x="14" y="5" width="4" height="14" rx="1" fill={color} />
    </Svg>
  );
}

function PlayGlyphIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
      <Path d="M8 5.5v13l10.5-6.5z" fill={color} />
    </Svg>
  );
}

function PageGridIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={15} height={15} viewBox="0 0 24 24" fill="none">
      <Path d="M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
    </Svg>
  );
}

function BookEmblemIcon({ color }: { color: string }): React.JSX.Element {
  return (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
      <Path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" stroke={color} strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

function FrostedGrainOverlay(): React.JSX.Element | null {
  if (Platform.OS !== 'web') return null;
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          opacity: 0.045,
          backgroundImage: FROSTED_GLASS_GRAIN_DATA_URI,
          borderRadius: 'inherit',
        } as unknown as object,
      ]}
    />
  );
}

function FrostedSwitch({
  value,
  onToggle,
  accessibilityLabel,
  glass,
}: {
  value: boolean;
  onToggle: () => void;
  accessibilityLabel: string;
  glass: FrostedGlassTokens;
}): React.JSX.Element {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={accessibilityLabel}
      hitSlop={resolveTouchHitSlop(24)}
      style={[
        styles.frostedSwitch,
        { backgroundColor: value ? glass.accent : glass.track },
      ]}
    >
      <View
        style={[
          styles.frostedSwitchKnob,
          value && styles.frostedSwitchKnobOn,
        ]}
      />
    </Pressable>
  );
}

function getOnlineComicPrefsStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    const storage = (globalThis as { localStorage?: Storage }).localStorage;
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') {
      return storage;
    }
  } catch {
    // ignore browser storage errors
  }
  return getNativePrefsStorage();
}

function loadSavedOnlineComicPrefs(
  hint: BookSourceBookItem['comicReadingHint'],
  isWide: boolean
): OnlineComicPrefs {
  const recommended = resolveRecommendedComicPrefs(hint, isWide);
  const defaults: OnlineComicPrefs = {
    mode: recommended.mode,
    direction: recommended.direction,
    canvasTheme: 'paper',
    webtoonMaxWidth: 860,
    dataSaver: nativeDataSaverPreference ?? false,
    brightness: 100,
    eyeCare: 0,
    autoNextChapter: true,
    showCornerHud: true,
  };
  try {
    const storage = getOnlineComicPrefsStorage();
    const rawV2 = storage?.getItem(COMIC_READER_PREFS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<OnlineComicPrefs>;
      const dataSaver = typeof parsed.dataSaver === 'boolean' ? parsed.dataSaver : defaults.dataSaver;
      if (Platform.OS !== 'web') {
        nativeDataSaverPreference = dataSaver;
      }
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
          parsed.canvasTheme === 'paper' ||
          parsed.canvasTheme === 'gray' ||
          parsed.canvasTheme === 'dark'
            ? parsed.canvasTheme
            : defaults.canvasTheme,
        webtoonMaxWidth:
          typeof parsed.webtoonMaxWidth === 'number' && parsed.webtoonMaxWidth >= 0
            ? parsed.webtoonMaxWidth
            : defaults.webtoonMaxWidth,
        dataSaver,
        brightness:
          typeof parsed.brightness === 'number'
            ? clampComicBrightness(parsed.brightness)
            : defaults.brightness,
        eyeCare:
          typeof parsed.eyeCare === 'number'
            ? clampComicEyeCare(parsed.eyeCare)
            : defaults.eyeCare,
        autoNextChapter:
          typeof parsed.autoNextChapter === 'boolean'
            ? parsed.autoNextChapter
            : defaults.autoNextChapter,
        showCornerHud:
          typeof parsed.showCornerHud === 'boolean'
            ? parsed.showCornerHud
            : defaults.showCornerHud,
      };
    }
    // Migrate non-theme reading prefs from v1 while adopting the new V3 default light frosted theme
    const rawV1 = storage?.getItem(COMIC_READER_PREFS_KEY_V1);
    if (!rawV1) return defaults;
    const legacy = JSON.parse(rawV1) as Partial<OnlineComicPrefs>;
    return {
      ...defaults,
      mode:
        legacy.mode === 'webtoon' || legacy.mode === 'single' || legacy.mode === 'spread'
          ? legacy.mode
          : defaults.mode,
      direction:
        legacy.direction === 'rtl' || legacy.direction === 'ltr'
          ? legacy.direction
          : defaults.direction,
      webtoonMaxWidth:
        typeof legacy.webtoonMaxWidth === 'number' && legacy.webtoonMaxWidth >= 0
          ? legacy.webtoonMaxWidth
          : defaults.webtoonMaxWidth,
      dataSaver: typeof legacy.dataSaver === 'boolean' ? legacy.dataSaver : defaults.dataSaver,
    };
  } catch {
    return defaults;
  }
}

function saveOnlineComicPrefs(prefs: OnlineComicPrefs): void {
  if (Platform.OS !== 'web') {
    nativeDataSaverPreference = prefs.dataSaver;
  }
  try {
    getOnlineComicPrefsStorage()?.setItem(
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

function warmNextChapterImages(urls: readonly string[]): void {
  if (Platform.OS === 'web') {
    const ImgCtor = (globalThis as { Image?: new () => HTMLImageElement }).Image;
    if (!ImgCtor) return;
    for (const raw of urls) {
      const resolved = resolveComicImageUrlForWeb(raw);
      if (!resolved) continue;
      try {
        const img = new ImgCtor();
        img.fetchPriority = 'low';
        img.decoding = 'async';
        img.src = resolved;
      } catch {
        // ignore prefetch errors
      }
    }
    return;
  }
  // 原生 Android / iOS：静默预拉前几页进图片缓存（避免切话白屏）
  for (const raw of urls) {
    const trimmed = raw.trim();
    if (!/^https?:\/\//i.test(trimmed)) continue;
    try {
      void Image.prefetch(trimmed).catch(() => {});
    } catch {
      // ignore prefetch errors
    }
  }
}

function stripPageRatio(page: ComicPageRef): number {
  return page.width && page.height && page.height > 0 ? page.width / page.height : 0.7;
}

function stripPageHeight(containerWidth: number, viewportHeight: number, ratio: number): number {
  return containerWidth > 0
    ? Math.round(containerWidth / Math.max(0.18, Math.min(3.5, ratio)))
    : Math.round(viewportHeight * 0.9);
}

interface ComicStreamPageImageProps {
  page: ComicPageRef;
  pageNumber: number;
  variant: 'webtoon' | 'paged';
  theme: OnlineComicTheme;
  viewportHeight: number;
  containerWidth: number;
  current: boolean;
  onImageMeasured?: (pageIndex: number, aspectRatio: number) => void;
  onRetry: () => void;
  onCanvasTap?: () => void;
}

const ComicStreamPageImage = React.memo(function ComicStreamPageImageImpl({
  page,
  pageNumber,
  variant,
  theme,
  viewportHeight,
  containerWidth,
  current,
  onImageMeasured,
  onRetry,
  onCanvasTap,
}: ComicStreamPageImageProps): React.JSX.Element {
  const [useFallbackSrc, setUseFallbackSrc] = useState(false);
  const [forceProxy, setForceProxy] = useState(false);
  const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [decodedImageUri, setDecodedImageUri] = useState('');
  const [measuredRatio, setMeasuredRatio] = useState<number>(() =>
    stripPageRatio(page)
  );

  const activeRawSrc =
    useFallbackSrc && page.fallbackSrc ? page.fallbackSrc : page.src ?? page.fallbackSrc ?? '';

  useEffect(() => {
    setUseFallbackSrc(false);
    setForceProxy(false);
    setDecodedImageUri('');
    setStatus(activeRawSrc ? 'loading' : 'error');
  }, [page.src, page.fallbackSrc]);

  useEffect(() => {
    if (page.contentTransform !== 'manwa_aes128_cbc') {
      setDecodedImageUri('');
      return;
    }
    if (!current || !activeRawSrc) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    const requestUrl = Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(activeRawSrc, { forceProxy: true })
      : activeRawSrc;
    setStatus('loading');
    setDecodedImageUri('');
    const deadline = setTimeout(() => controller.abort(), VISIBLE_IMAGE_TIMEOUT_MS);
    const nativeHeaders = Platform.OS === 'web' ? undefined : getComicImageHeaders(activeRawSrc);
    void fetch(requestUrl, {
      method: 'GET',
      headers: {
        Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        ...(nativeHeaders ?? {}),
      },
      credentials: 'omit',
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error(`图片请求失败（HTTP ${response.status}）。`);
      const decoded = decodeManwaImage(new Uint8Array(await response.arrayBuffer()));
      if (Platform.OS === 'web') {
        const buffer = decoded.bytes.buffer.slice(
          decoded.bytes.byteOffset,
          decoded.bytes.byteOffset + decoded.bytes.byteLength
        ) as ArrayBuffer;
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: decoded.mimeType }));
        return objectUrl;
      }
      return `data:${decoded.mimeType};base64,${decoded.base64}`;
    }).then((uri) => {
      setDecodedImageUri(uri);
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('error');
    }).finally(() => clearTimeout(deadline));
    return () => {
      clearTimeout(deadline);
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeRawSrc, current, page.contentTransform]);

  const resolvedUri = useMemo(() => {
    if (!activeRawSrc) return '';
    if (page.contentTransform === 'manwa_aes128_cbc') return decodedImageUri;
    if (Platform.OS !== 'web') return activeRawSrc;
    return resolveComicImageUrlForWeb(activeRawSrc, { forceProxy });
  }, [activeRawSrc, decodedImageUri, forceProxy, page.contentTransform]);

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

  useEffect(() => {
    if (!current || status !== 'loading' || !resolvedUri) return;
    const deadline = setTimeout(handleError, VISIBLE_IMAGE_TIMEOUT_MS);
    return () => clearTimeout(deadline);
  }, [current, status, resolvedUri, handleError]);

  if (status === 'error' || (!resolvedUri && status !== 'loading')) {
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
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={`重新加载第 ${pageNumber} 页`}
          style={({ pressed }) => [
            styles.pageRetryBtn,
            { backgroundColor: theme.accent },
            pressed && { opacity: 0.8 },
          ]}
        >
          <RefreshIcon size={13} color="#FFFFFF" strokeWidth={2.2} />
          <Text style={styles.pageRetryBtnText}>重新加载页图</Text>
        </Pressable>
      </View>
    );
  }

  if (variant === 'webtoon') {
    const computedHeight = stripPageHeight(containerWidth, viewportHeight, measuredRatio);

    if (Platform.OS === 'web') {
      return (
        <View style={[styles.webtoonPageBox, { minHeight: computedHeight }]}>
          {status === 'loading' ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                styles.webtoonSkeleton,
                { backgroundColor: theme.glass.recessedBg },
              ]}
            >
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.pageNumHint, { color: theme.muted }]}>
                第 {pageNumber} 页
              </Text>
            </View>
          ) : null}
          <img
            key={resolvedUri}
            src={resolvedUri}
            alt={page.alt || `第 ${pageNumber} 页`}
            loading={current ? 'eager' : 'lazy'}
            fetchPriority={current ? 'high' : 'auto'}
            width={Math.round(containerWidth || viewportHeight * 0.65)}
            height={computedHeight}
            decoding="async"
            onClick={onCanvasTap}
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
              display: 'block',
              opacity: status === 'loaded' ? 1 : 0,
              width: '100%',
              height: 'auto',
              userSelect: 'none',
              backgroundColor: theme.bg,
              cursor: onCanvasTap ? 'pointer' : 'default',
            }}
          />
        </View>
      );
    }

    return (
      <Pressable
        onPress={onCanvasTap}
        style={[styles.webtoonPageBox, { height: computedHeight }]}
      >
        {status === 'loading' ? (
          <View style={[StyleSheet.absoluteFill, styles.pageLoadingOverlay]}>
            <ActivityIndicator size="small" color={theme.accent} />
          </View>
        ) : null}
        <Image
          key={resolvedUri}
          source={(() => {
            const headers = getComicImageHeaders(activeRawSrc);
            return headers ? { uri: resolvedUri, headers } : { uri: resolvedUri };
          })()}
          resizeMode="contain"
          onLoad={handleLoad}
          onError={handleError}
          style={{ width: '100%', height: computedHeight }}
        />
      </Pressable>
    );
  }

  // Paged / Spread item
  const maxPageHeight = Math.max(1, viewportHeight);
  if (Platform.OS === 'web') {
    return (
      <View pointerEvents="none" style={[styles.pagedImageSlot, { height: maxPageHeight }]}>
        {status === 'loading' ? (
          <View style={[StyleSheet.absoluteFill, styles.pageLoadingOverlay]}>
            <ActivityIndicator size="small" color={theme.accent} />
            <Text style={[styles.pageNumHint, { color: theme.muted }]}>
              正在加载第 {pageNumber} 页…
            </Text>
          </View>
        ) : null}
        <img
          key={resolvedUri}
          src={resolvedUri}
          alt={page.alt || `第 ${pageNumber} 页`}
          fetchPriority="high"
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
            display: 'block',
            opacity: status === 'loaded' ? 1 : 0,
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
    <View pointerEvents="none" style={[styles.pagedImageSlot, { height: maxPageHeight, width: '100%' }]}>
      {status === 'loading' ? (
        <View style={[StyleSheet.absoluteFill, styles.pageLoadingOverlay]}>
          <ActivityIndicator size="small" color={theme.accent} />
        </View>
      ) : null}
      <Image
        key={resolvedUri}
        source={(() => {
          const headers = getComicImageHeaders(activeRawSrc);
          return headers ? { uri: resolvedUri, headers } : { uri: resolvedUri };
        })()}
        resizeMode="contain"
        onLoad={handleLoad}
        onError={handleError}
        style={{ width: '100%', height: maxPageHeight }}
      />
    </View>
  );
});

export function OnlineComicReader(props: OnlineComicReaderProps): React.JSX.Element | null {
  if (!props.visible || !props.book || !props.source) return null;
  // 切书或切换同名书的来源时，先丢弃上次会话的章节与页码，再创建新会话。
  const key = JSON.stringify([props.source.id, props.book.id]);
  return <OnlineComicSession key={key} {...props} />;
}

function OnlineComicSession({
  visible,
  book,
  source,
  catalog,
  initialChapterIndex = 0,
  initialChapterId,
  initialChapterPreview,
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
  const previewProtocol = book && source ? detectComicPreviewProtocol(book, source, catalog) ?? undefined : undefined;

  const [prefs, setPrefs] = useState<OnlineComicPrefs>(() =>
    loadSavedOnlineComicPrefs(book?.comicReadingHint, isWide)
  );
  const [chromeVisible, setChromeVisible] = useState(true);
  const [activePanel, setActivePanel] = useState<
    'chapters' | 'brightness' | 'settings' | 'pages' | null
  >(null);
  const [pagedAreaHeight, setPagedAreaHeight] = useState(0);
  const [tocOrder, setTocOrder] = useState<'asc' | 'desc'>('asc');
  const [tocSearch, setTocSearch] = useState('');
  const [tocViewMode, setTocViewMode] = useState<'grid' | 'list'>('grid');
  const [tocRangeKey, setTocRangeKey] = useState<string>('all');
  const [autoScrollActive, setAutoScrollActive] = useState(false);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const [autoScrollSpeed, setAutoScrollSpeed] = useState<0.6 | 1.3 | 2.4>(1.3);
  const [scrubbing, setScrubbing] = useState(false);
  const [clockLabel, setClockLabel] = useState(() => formatClockHHMM());
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollOffsetRef = useRef(0);
  const tocScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  const flashToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 1800);
  }, []);

  useEffect(() => {
    if (visible && Platform.OS === 'web') ensureOnlineComicCss();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    setClockLabel(formatClockHHMM());
    const timer = setInterval(() => setClockLabel(formatClockHHMM()), 30_000);
    return () => clearInterval(timer);
  }, [visible]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Chapter list state
  const [chapters, setChapters] = useState<ComicPreviewChapter[]>([]);
  const [hasMoreChapters, setHasMoreChapters] = useState(false);
  const [nextChapterOffset, setNextChapterOffset] = useState<number | undefined>(undefined);
  const [chaptersLoading, setChaptersLoading] = useState(false);
  const [loadingMoreChapters, setLoadingMoreChapters] = useState(false);
  const [loadMoreChaptersError, setLoadMoreChaptersError] = useState<string | null>(null);
  const chapterPageRequest = useRef<AbortController | null>(null);
  const [chaptersError, setChaptersError] = useState<string | null>(null);
  const [chaptersReloadTick, setChaptersReloadTick] = useState(0);
  const refreshChapterList = useRef(false);

  // Active chapter & page state
  const [activeChapterIdx, setActiveChapterIdx] = useState(0);
  const [loadedPages, setLoadedPages] = useState<{ chapterId: string; pages: ComicPageRef[] } | null>(null);
  const [pagesLoading, setPagesLoading] = useState(false);
  const [pagesError, setPagesError] = useState<string | null>(null);
  const [pagesReloadTick, setPagesReloadTick] = useState(0);
  const refreshChapterPages = useRef(false);
  const [currentPageIndex, setCurrentPageIndex] = useState(0);
  const sliderWidthsRef = useRef<Record<string, number>>({});
  const [webtoonContainerWidth, setWebtoonContainerWidth] = useState(0);

  const webtoonScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const webtoonContentHeightRef = useRef(0);
  const webtoonViewportHeightRef = useRef(0);
  const prefetchedPagesRef = useRef<Map<string, { pages: ComicPageRef[]; fetchedAt: number }>>(
    new Map()
  );
  const COMIC_PREFETCH_TTL_MS = 10 * 60 * 1000;
  const preloadingChapterKeysRef = useRef<Set<string>>(new Set());
  const pagePositionsRef = useRef<number[]>([]);
  const restoreWebtoonPageRef = useRef<number | null>(null);
  const webtoonScrollTargetRef = useRef<{ pageIndex: number; offset: number; previousOffset?: number } | null>(null);
  const readingPageRef = useRef(Math.max(0, initialPageIndex));
  const webtoonColumnWidthRef = useRef(0);
  const lastSavedKeyRef = useRef<string>('');
  const onSaveProgressRef = useRef(onSaveProgress);
  onSaveProgressRef.current = onSaveProgress;

  const theme = CANVAS_THEMES[prefs.canvasTheme];
  const effectiveMode: ComicReadingMode =
    prefs.mode === 'spread' && !isWide ? 'single' : prefs.mode;

  const setReadingPage = useCallback((index: number) => {
    readingPageRef.current = index;
    setCurrentPageIndex(index);
  }, []);

  const scrollWebtoonToOffset = useCallback((pageIndex: number, offset: number) => {
    const scrollView = webtoonScrollRef.current;
    if (!scrollView) return;
    const y = Math.max(0, offset);
    const previous = webtoonScrollTargetRef.current;
    webtoonScrollTargetRef.current = {
      pageIndex,
      offset: y,
      previousOffset: previous?.pageIndex === pageIndex ? previous.offset : undefined,
    };
    scrollView.scrollTo({ y, animated: false });
  }, []);

  const updatePrefs = useCallback((patch: Partial<OnlineComicPrefs>) => {
    const next = { ...prefs, ...patch };
    if (next.mode === 'webtoon' && prefs.mode !== 'webtoon') {
      pagePositionsRef.current = [];
      webtoonColumnWidthRef.current = 0;
      webtoonScrollTargetRef.current = null;
      restoreWebtoonPageRef.current = readingPageRef.current > 0 ? readingPageRef.current : null;
    }
    saveOnlineComicPrefs(next);
    setPrefs(next);
  }, [prefs]);

  useEffect(() => () => {
    chapterPageRequest.current?.abort();
    chapterPageRequest.current = null;
  }, []);

  // 1. Fetch online chapter list lazily
  useEffect(() => {
    if (!visible || !book || !source) return;
    const controller = new AbortController();
    let cancelled = false;
    const forceRefresh = refreshChapterList.current;
    refreshChapterList.current = false;

    setChaptersLoading(true);
    setChaptersError(null);

    const fetchChapterPage = (offset: number) => fetchComicChapterPreviewList({
      book, source, catalog, offset, limit: 60, signal: controller.signal, forceRefresh,
    });
    const loadInitialChapters = async () => {
      let page = !forceRefresh && initialChapterPreview?.chapters.length
        ? initialChapterPreview
        : await fetchChapterPage(0);
      const loaded = new Map(page.chapters.map((chapter) => [chapter.id, chapter]));
      let offset = 0;
      let fetchedPages = 0;
      while (
        !controller.signal.aborted &&
        page.hasMoreChapters &&
        page.nextOffset !== undefined &&
        page.nextOffset > offset &&
        fetchedPages < 15 &&
        (initialChapterId ? !loaded.has(initialChapterId) : initialChapterIndex >= loaded.size)
      ) {
        offset = page.nextOffset;
        fetchedPages += 1;
        page = await fetchChapterPage(offset);
        for (const chapter of page.chapters) {
          if (!loaded.has(chapter.id)) loaded.set(chapter.id, chapter);
        }
      }
      return { ...page, chapters: [...loaded.values()] };
    };

    void loadInitialChapters()
      .then((res) => {
        if (cancelled) return;
        setChapters(res.chapters);
        setHasMoreChapters(Boolean(res.hasMoreChapters));
        setNextChapterOffset(res.nextOffset);
        const requested = initialChapterId ? res.chapters.findIndex((chapter) => chapter.id === initialChapterId) : -1;
        setActiveChapterIdx(requested >= 0 ? requested : Math.max(0, Math.min(initialChapterIndex, res.chapters.length - 1)));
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
  }, [visible, book, source, catalog, initialChapterIndex, initialChapterId, initialChapterPreview, chaptersReloadTick]);

  const handleLoadMoreChapters = useCallback(async () => {
    if (!visible || !book || !source || chapterPageRequest.current || !hasMoreChapters || nextChapterOffset === undefined) return;
    const offset = nextChapterOffset;
    const controller = new AbortController();
    chapterPageRequest.current = controller;
    setLoadingMoreChapters(true);
    setLoadMoreChaptersError(null);
    try {
      const res = await fetchComicChapterPreviewList({
        book,
        source,
        catalog,
        offset,
        limit: 60,
        signal: controller.signal,
        forceRefresh: Boolean(loadMoreChaptersError),
      });
      if (controller.signal.aborted) return;
      setChapters((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        const seenNumbers = new Set(
          prev
            .map((c) => c.chapterNumber?.trim())
            .filter((n): n is string => Boolean(n))
        );
        const merged = [...prev];
        for (const ch of res.chapters) {
          const chNum = ch.chapterNumber?.trim();
          if (seen.has(ch.id)) continue;
          if (chNum && seenNumbers.has(chNum)) continue;
          seen.add(ch.id);
          if (chNum) seenNumbers.add(chNum);
          merged.push(ch);
        }
        return merged;
      });
      setHasMoreChapters(Boolean(res.hasMoreChapters && res.nextOffset !== undefined && res.nextOffset > offset));
      setNextChapterOffset(res.nextOffset);
    } catch (err: unknown) {
      if (!controller.signal.aborted) setLoadMoreChaptersError(
        err instanceof Error && err.message.trim() ? err.message : '后续章节加载失败，请重试。'
      );
    } finally {
      if (chapterPageRequest.current === controller) {
        chapterPageRequest.current = null;
        setLoadingMoreChapters(false);
      }
    }
  }, [visible, book, source, catalog, hasMoreChapters, nextChapterOffset, loadMoreChaptersError]);

  const activeChapter = chapters[activeChapterIdx] ?? null;
  const pages = useMemo(
    () => loadedPages && loadedPages.chapterId === activeChapter?.id ? loadedPages.pages : [],
    [loadedPages, activeChapter?.id]
  );
  const mangaDexCredit = previewProtocol === 'mangadex_v5'
    ? activeChapter?.scanlationCredit
      ? `MangaDex · 译制组 ${activeChapter.scanlationCredit}`
      : 'MangaDex'
    : null;
  const hasPrevChapter = activeChapterIdx > 0;
  const hasNextChapter = activeChapterIdx >= 0 && activeChapterIdx < chapters.length - 1;
  const retryActivePages = useCallback(() => {
    refreshChapterPages.current = true;
    setPagesReloadTick((n) => n + 1);
  }, []);

  // 2. Resolve ONLY the active chapter's image pages on demand
  useEffect(() => {
    if (!visible || !book || !source || !activeChapter) return;
    const forceRefresh = refreshChapterPages.current;
    refreshChapterPages.current = false;
    const cacheKey = `${activeChapter.id}::${prefs.dataSaver ? 'saver' : 'hd'}`;
    const showPages = (chapterPages: ComicPageRef[]) => {
      const previousPage = readingPageRef.current;
      const startPage = clampComicPageIndex(previousPage, chapterPages.length);
      const y = pagePositionsRef.current[startPage];
      if (startPage > 0 && typeof y !== 'number') {
        restoreWebtoonPageRef.current = startPage;
      } else {
        restoreWebtoonPageRef.current = null;
        if (startPage === 0 || startPage !== previousPage) {
          scrollWebtoonToOffset(startPage, y ?? 0);
        }
      }
      setReadingPage(startPage);
      setLoadedPages({ chapterId: activeChapter.id, pages: chapterPages });
      setPagesLoading(false);
    };
    const cachedEntry = prefetchedPagesRef.current.get(cacheKey);
    const cachedFresh =
      cachedEntry &&
      cachedEntry.pages.length > 0 &&
      Date.now() - cachedEntry.fetchedAt < COMIC_PREFETCH_TTL_MS
        ? cachedEntry.pages
        : null;
    if (cachedEntry && !cachedFresh) {
      prefetchedPagesRef.current.delete(cacheKey);
    }
    if (!forceRefresh && cachedFresh) {
      setPagesError(null);
      showPages(cachedFresh);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setPagesLoading(true);
    setPagesError(null);
    setLoadedPages(null);
    pagePositionsRef.current = [];

    resolveOnlineComicChapterPages({
      protocol: previewProtocol,
      book,
      source,
      chapter: activeChapter,
      dataSaver: prefs.dataSaver,
      signal: controller.signal,
      forceRefresh,
    })
      .then((resolvedPages) => {
        if (cancelled) return;
        prefetchedPagesRef.current.set(cacheKey, {
          pages: resolvedPages,
          fetchedAt: Date.now(),
        });
        showPages(resolvedPages);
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
  }, [visible, book, source, previewProtocol, activeChapter, prefs.dataSaver, pagesReloadTick, scrollWebtoonToOffset, setReadingPage]);

  // 3. Resolve the next chapter near its end without competing for current page image bandwidth.
  useEffect(() => {
    if (!visible || pages.length === 0) return;

    // Pre-resolve next chapter silently when near the end (regardless of autoNextChapter, so manual swipes are instant too)
    if (
      book &&
      source &&
      hasNextChapter &&
      shouldPreloadNextChapter(currentPageIndex, pages.length)
    ) {
      const nextChapter = chapters[activeChapterIdx + 1];
      if (!nextChapter) return;
      const nextKey = `${nextChapter.id}::${prefs.dataSaver ? 'saver' : 'hd'}`;
      const existingNext = prefetchedPagesRef.current.get(nextKey);
      const nextStillFresh =
        existingNext &&
        Date.now() - existingNext.fetchedAt < COMIC_PREFETCH_TTL_MS;
      if (nextStillFresh || preloadingChapterKeysRef.current.has(nextKey)) {
        return;
      }
      preloadingChapterKeysRef.current.add(nextKey);
      const controller = new AbortController();
      resolveOnlineComicChapterPages({
        protocol: previewProtocol,
        book,
        source,
        chapter: nextChapter,
        dataSaver: prefs.dataSaver,
        signal: controller.signal,
      })
        .then((nextPages) => {
          if (controller.signal.aborted || nextPages.length === 0) return;
          prefetchedPagesRef.current.set(nextKey, {
            pages: nextPages,
            fetchedAt: Date.now(),
          });
          const warmFirstThree = nextPages
            .slice(0, 3)
            .map((p) => p.src)
            .filter((s): s is string => Boolean(s));
          warmNextChapterImages(warmFirstThree);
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
    previewProtocol,
    chapters,
    activeChapterIdx,
    hasNextChapter,
    currentPageIndex,
    pages,
    prefs.dataSaver,
    prefs.autoNextChapter,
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
      setActivePanel(null);
      if (nextIdx === activeChapterIdx) return;
      pagePositionsRef.current = [];
      restoreWebtoonPageRef.current = null;
      webtoonScrollTargetRef.current = null;
      setActiveChapterIdx(nextIdx);
      setReadingPage(0);
    },
    [chapters.length, activeChapterIdx, setReadingPage]
  );

  const goToPage = useCallback(
    (targetPage: number) => {
      if (pages.length === 0) return;
      const clamped = clampComicPageIndex(targetPage, pages.length);
      setReadingPage(clamped);
      if (effectiveMode === 'webtoon') {
        const y = pagePositionsRef.current[clamped];
        if (typeof y === 'number') {
          restoreWebtoonPageRef.current = null;
          scrollWebtoonToOffset(clamped, y);
        } else {
          restoreWebtoonPageRef.current = clamped;
        }
      }
    },
    [pages.length, effectiveMode, scrollWebtoonToOffset, setReadingPage]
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
        setReadingPage(nextPage);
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
      setReadingPage,
    ]
  );

  const handleReaderBack = useCallback(() => {
    if (activePanel) setActivePanel(null);
    else if (!chromeVisible) setChromeVisible(true);
    else onClose();
  }, [activePanel, chromeVisible, onClose]);

  // Web keyboard navigation (including focused controls and panel dismissal).
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const win = globalThis as unknown as {
      addEventListener?: (t: string, fn: (e: KeyboardEvent) => void) => void;
      removeEventListener?: (t: string, fn: (e: KeyboardEvent) => void) => void;
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        handleReaderBack();
        return;
      }
      if (activePanel || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() ?? '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;

      if (effectiveMode !== 'webtoon') {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          stepPage(prefs.direction === 'rtl' ? -1 : 1);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          stepPage(prefs.direction === 'rtl' ? 1 : -1);
        } else if (event.key === ' ' && !target?.closest('button, a, [role="button"], [role="adjustable"]')) {
          event.preventDefault();
          stepPage(1);
        }
      }
    };
    win.addEventListener?.('keydown', handleKeyDown);
    return () => {
      win.removeEventListener?.('keydown', handleKeyDown);
    };
  }, [visible, activePanel, handleReaderBack, effectiveMode, prefs.direction, stepPage]);

  const handleWebtoonScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (activePanel || pages.length === 0 || restoreWebtoonPageRef.current !== null) return;
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const offsetY = contentOffset.y;
      scrollOffsetRef.current = offsetY;
      webtoonContentHeightRef.current = contentSize.height;
      webtoonViewportHeightRef.current = layoutMeasurement.height;
      const layoutH = layoutMeasurement.height;
      const maxOffset = Math.max(0, contentSize.height - layoutH);
      const scrollTarget = webtoonScrollTargetRef.current;
      if (scrollTarget !== null) {
        // A layout update can leave a queued event from the old position of the same page.
        if (Math.abs(offsetY - Math.min(scrollTarget.offset, maxOffset)) < 2 ||
            (scrollTarget.previousOffset !== undefined &&
              Math.abs(offsetY - Math.min(scrollTarget.previousOffset, maxOffset)) < 2)) return;
        webtoonScrollTargetRef.current = null;
      }
      if (offsetY > 0 && offsetY >= maxOffset - 2) {
        if (readingPageRef.current !== pages.length - 1) setReadingPage(pages.length - 1);
        return;
      }
      const probeY = offsetY + layoutH * 0.35;
      const positions = pagePositionsRef.current;
      let detected = 0;
      for (let i = 0; i < pages.length; i += 1) {
        const y = positions[i];
        if (typeof y === 'number' && y <= probeY) {
          detected = i;
        }
      }
      if (detected !== readingPageRef.current) {
        setReadingPage(detected);
      }
    },
    [activePanel, pages.length, setReadingPage]
  );

  const handleWebtoonColumnLayout = useCallback((event: LayoutChangeEvent) => {
    const columnWidth = Math.round(event.nativeEvent.layout.width);
    if (columnWidth <= 0 || columnWidth === webtoonColumnWidthRef.current) return;
    if (webtoonColumnWidthRef.current > 0 && readingPageRef.current > 0) {
      restoreWebtoonPageRef.current = readingPageRef.current;
    }
    webtoonColumnWidthRef.current = columnWidth;
    setWebtoonContainerWidth(columnWidth);
  }, []);

  const handlePageMeasured = useCallback((pageIdx: number, ratio: number) => {
    // Update width/height hint for wide spread detection in paged/spread modes
    setLoadedPages((prev) => {
      if (!prev || prev.chapterId !== activeChapter?.id) return prev;
      const existing = prev.pages[pageIdx];
      if (!existing || (existing.width && existing.height)) return prev;
      const next = [...prev.pages];
      next[pageIdx] = { ...existing, width: Math.round(ratio * 1000), height: 1000 };
      return { ...prev, pages: next };
    });
  }, [activeChapter?.id]);

  // Smooth Auto-Scroll loop for Webtoon mode
  useEffect(() => {
    if (
      !visible ||
      !autoScrollActive ||
      autoScrollPaused ||
      effectiveMode !== 'webtoon' ||
      Boolean(activePanel) ||
      pagesLoading ||
      pages.length === 0
    ) {
      return undefined;
    }

    if (Platform.OS === 'web') {
      let rafId = 0;
      const step = () => {
        const refObj = webtoonScrollRef.current as unknown as {
          getScrollableNode?: () => HTMLElement | null;
        } | null;
        const node = refObj?.getScrollableNode?.();
        if (node) {
          const maxScroll = Math.max(0, node.scrollHeight - node.clientHeight);
          if (node.scrollTop >= maxScroll - 2) {
            setAutoScrollPaused(true);
            flashToast('已滚至本话末尾');
            return;
          }
          node.scrollTop += autoScrollSpeed;
          scrollOffsetRef.current = node.scrollTop;
        } else {
          scrollOffsetRef.current += autoScrollSpeed;
          webtoonScrollRef.current?.scrollTo({
            y: scrollOffsetRef.current,
            animated: false,
          });
        }
        rafId = requestAnimationFrame(step);
      };
      rafId = requestAnimationFrame(step);
      return () => cancelAnimationFrame(rafId);
    }

    const timer = setInterval(() => {
      const contentH = webtoonContentHeightRef.current;
      const viewportH = webtoonViewportHeightRef.current || height;
      const maxScroll = contentH > 0 ? Math.max(0, contentH - viewportH) : Number.POSITIVE_INFINITY;
      if (Number.isFinite(maxScroll) && scrollOffsetRef.current >= maxScroll - 2) {
        setAutoScrollPaused(true);
        flashToast('已滚至本话末尾');
        return;
      }
      scrollOffsetRef.current = Math.min(
        maxScroll,
        scrollOffsetRef.current + autoScrollSpeed * 2.2
      );
      webtoonScrollRef.current?.scrollTo({
        y: scrollOffsetRef.current,
        animated: false,
      });
    }, 32);
    return () => clearInterval(timer);
  }, [
    visible,
    autoScrollActive,
    autoScrollPaused,
    autoScrollSpeed,
    effectiveMode,
    activePanel,
    pagesLoading,
    pages.length,
    flashToast,
  ]);

  const toggleAutoScroll = useCallback(() => {
    if (autoScrollActive) {
      setAutoScrollActive(false);
      setAutoScrollPaused(false);
      flashToast('已关闭自动滚动');
      return;
    }
    if (effectiveMode !== 'webtoon') {
      updatePrefs({ mode: 'webtoon' });
    }
    setActivePanel(null);
    setChromeVisible(false);
    setAutoScrollActive(true);
    setAutoScrollPaused(false);
    flashToast('已开启自动滚动');
  }, [autoScrollActive, effectiveMode, updatePrefs, flashToast]);

  const applyAtmospherePreset = useCallback(
    (presetKey: ComicAtmospherePresetKey) => {
      const preset = COMIC_ATMOSPHERE_PRESETS[presetKey];
      updatePrefs({
        canvasTheme: preset.canvasTheme,
        brightness: preset.brightness,
        eyeCare: preset.eyeCare,
      });
      flashToast(`已切换为「${preset.label}」`);
    },
    [updatePrefs, flashToast]
  );

  const handleCanvasTap = useCallback(() => {
    if (activePanel) {
      setActivePanel(null);
      return;
    }
    setChromeVisible((prev) => !prev);
  }, [activePanel]);

  const tocRangeBuckets = useMemo(
    () => buildTocRangeBuckets(chapters.length),
    [chapters.length]
  );

  const filteredTocChapters = useMemo(() => {
    const q = tocSearch.trim().toLowerCase();
    const bucket = tocRangeBuckets.find((b) => b.key === tocRangeKey);
    const list = chapters
      .map((ch, idx) => ({ chapter: ch, idx }))
      .filter(({ chapter, idx }) => {
        if (!q && bucket && bucket.key !== 'all') {
          if (idx < bucket.start || idx >= bucket.end) return false;
        }
        if (!q) return true;
        return (
          chapter.title.toLowerCase().includes(q) ||
          (chapter.chapterNumber ?? '').toLowerCase().includes(q) ||
          String(idx + 1).includes(q)
        );
      });
    return tocOrder === 'desc' ? list.reverse() : list;
  }, [chapters, tocSearch, tocOrder, tocRangeBuckets, tocRangeKey]);

  const locateCurrentChapter = useCallback(() => {
    setTocSearch('');
    setTocRangeKey('all');
    const approxRowH = tocViewMode === 'grid' ? 18 : 50;
    const visualIdx =
      tocOrder === 'desc'
        ? Math.max(0, chapters.length - 1 - activeChapterIdx)
        : activeChapterIdx;
    const targetY = Math.max(0, visualIdx * approxRowH - 80);
    tocScrollRef.current?.scrollTo({ y: targetY, animated: true });
    flashToast(`已定位至 ${formatChapterName(activeChapter)}`);
  }, [activeChapterIdx, activeChapter, chapters.length, tocOrder, tocViewMode, flashToast]);

  const { isDark: appIsDark, palette: appPalette } = useAppTheme();
  const isWeb = Platform.OS === 'web';
  const canvasGlass = theme.glass;
  const chromeDark = appIsDark || canvasGlass.isDark;
  const glass = chromeDark && !canvasGlass.isDark ? FROSTED_GLASS_THEMES.dark : canvasGlass;
  const chromeRim = chromeDark ? appPalette.specularRim : appPalette.hairlineStrong;
  const webGlassBlur = isWeb
    ? ({
        backdropFilter: 'blur(20px) saturate(160%)',
        WebkitBackdropFilter: 'blur(20px) saturate(160%)',
      } as object)
    : undefined;
  const topSafePad = isWeb ? 0 : insets?.top ?? 0;
  const bottomSafePad = isWeb ? 0 : insets?.bottom ?? 0;
  const webtoonEffectiveWidth =
    prefs.webtoonMaxWidth > 0 ? Math.min(width, prefs.webtoonMaxWidth) : width;

  const progressRatio =
    pages.length > 1 ? Math.max(0, Math.min(1, currentPageIndex / (pages.length - 1))) : pages.length === 1 ? 1 : 0;
  const progressPct = Math.round(progressRatio * 100);
  const pagePosition = pages.length > 0 ? `${currentPageIndex + 1}/${pages.length}` : '跳页';
  const dimmerOpacity = computeComicDimmerOpacity(prefs.brightness);
  const eyeCareOpacity = computeComicEyeCareOpacity(prefs.eyeCare);
  const activeAtmosphereKey: ComicAtmospherePresetKey | null =
    prefs.canvasTheme === 'paper' && prefs.brightness === 100 && prefs.eyeCare === 0
      ? 'day'
      : prefs.canvasTheme === 'paper' && prefs.brightness === 88 && prefs.eyeCare === 22
        ? 'warm'
        : prefs.canvasTheme === 'dark' && prefs.brightness === 68 && prefs.eyeCare === 12
          ? 'night'
          : null;
  const webNowrap = isWeb ? ({ whiteSpace: 'nowrap' } as unknown as object) : undefined;
  const comicBlurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const nativeGlassBg = !isWeb ? ({ backgroundColor: 'transparent' } as object) : undefined;

  const renderChapterEndBar = () => {
    if (!activeChapter || pages.length === 0) return null;
    const prevCh = hasPrevChapter ? chapters[activeChapterIdx - 1] : null;
    const nextCh = hasNextChapter ? chapters[activeChapterIdx + 1] : null;
    return (
      <View
        style={[
          styles.endChapterBar,
          getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
          webGlassBlur,
          { borderColor: chromeRim },
        ]}
      >
        <FrostedGrainOverlay />
        <Text style={[styles.endChapterHint, { color: glass.muted }]} numberOfLines={1}>
          已读完 · {formatChapterName(activeChapter)}
        </Text>
        <View style={styles.endChapterBtnRow}>
          <Pressable
            onPress={() => hasPrevChapter && goToChapter(activeChapterIdx - 1)}
            disabled={!hasPrevChapter}
            accessibilityRole="button"
            accessibilityLabel={prevCh ? `上一话：${formatChapterName(prevCh)}` : '已是第一话'}
            style={({ pressed }) => [
              styles.endChapterSecondaryBtn,
              { borderColor: glass.border, backgroundColor: glass.cardBg },
              !hasPrevChapter && { opacity: 0.4 },
              pressed && hasPrevChapter && { opacity: 0.75 },
            ]}
          >
            <BackIcon size={14} color={glass.ink} strokeWidth={2.1} />
            <Text style={[styles.endChapterSecondaryText, { color: glass.ink }, webNowrap]} numberOfLines={1}>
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
                { backgroundColor: glass.accent },
                isWeb && ({ backgroundImage: glass.followGradient } as unknown as object),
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
                { backgroundColor: glass.accent },
                pressed && { opacity: 0.84 },
              ]}
            >
              <Text style={styles.endChapterPrimaryText}>
                {loadingMoreChapters ? '加载中…' : '加载更多章节'}
              </Text>
            </Pressable>
          ) : (
            <View style={[styles.endChapterDonePill, { borderColor: glass.border, backgroundColor: glass.cardBg }]}>
              <Text style={[styles.endChapterDoneText, { color: glass.muted }]}>
                已是最新一话
              </Text>
            </View>
          )}
        </View>
      </View>
    );
  };

  const renderRangeSlider = (opts: {
    value: number;
    min: number;
    max: number;
    accentColor: string;
    accessibilityLabel: string;
    onChange: (val: number) => void;
    onStart?: () => void;
    onEnd?: () => void;
  }) => {
    const pct = opts.max > opts.min
      ? Math.max(0, Math.min(100, ((opts.value - opts.min) / (opts.max - opts.min)) * 100))
      : 0;

    if (isWeb) {
      return (
        <input
          type="range"
          min={opts.min}
          max={opts.max}
          value={opts.value}
          aria-label={opts.accessibilityLabel}
          className="lt-frosted-slider"
          onPointerDown={opts.onStart}
          onPointerUp={opts.onEnd}
          onPointerCancel={opts.onEnd}
          onBlur={opts.onEnd}
          onChange={(e) => opts.onChange(Number(e.target.value))}
          style={
            {
              flex: 1,
              minWidth: 0,
              width: '100%',
              background: `linear-gradient(90deg, ${opts.accentColor} ${pct}%, ${glass.track} ${pct}%)`,
              '--lt-thumb-color': opts.accentColor,
            } as React.CSSProperties
          }
        />
      );
    }

    const sliderKey = opts.accessibilityLabel;
    return (
      <Pressable
        onLayout={(event) => {
          sliderWidthsRef.current[sliderKey] = event.nativeEvent.layout.width;
        }}
        disabled={opts.max <= opts.min}
        onPress={(event) => {
          const trackW = sliderWidthsRef.current[sliderKey] ?? 0;
          if (trackW <= 0) return;
          const ratio = Math.max(0, Math.min(1, event.nativeEvent.locationX / trackW));
          opts.onChange(Math.round(opts.min + ratio * (opts.max - opts.min)));
        }}
        accessibilityRole="adjustable"
        accessibilityLabel={opts.accessibilityLabel}
        accessibilityValue={{ min: opts.min, now: opts.value, max: opts.max }}
        style={styles.scrubTrackHit}
      >
        <View pointerEvents="none" style={[styles.scrubTrackBg, { backgroundColor: glass.track }]}>
          <View
            style={[
              styles.scrubTrackFill,
              { width: `${pct}%`, backgroundColor: opts.accentColor },
            ]}
          />
          <View
            style={[
              styles.scrubThumb,
              { left: `${pct}%`, borderColor: opts.accentColor },
            ]}
          />
        </View>
      </Pressable>
    );
  };

  return (
    <Modal
      visible={visible && Boolean(book)}
      animationType="fade"
      onRequestClose={handleReaderBack}
      statusBarTranslucent
    >
      {book ? (
        <View style={[styles.readerBackdrop, { backgroundColor: canvasGlass.canvas }]}>
          <View
            testID={testID}
            data-reader-theme={prefs.canvasTheme}
            style={[styles.readerRoot, { maxWidth: width, backgroundColor: canvasGlass.canvas }]}
          >
            {/* Full-bleed Comic Reading Stage wrapped in FrostedBlurTarget for live Android RenderEffect blur */}
            <FrostedBlurTarget targetRef={comicBlurTargetRef} style={styles.canvasFlex}>
              <View
                style={styles.canvasFlex}
                accessibilityElementsHidden={Boolean(activePanel)}
                importantForAccessibility={activePanel ? 'no-hide-descendants' : 'auto'}
              >
              {chaptersLoading ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <ActivityIndicator size="large" color={glass.accent} />
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>正在连接在线漫画目录…</Text>
                  </View>
                </View>
              ) : chaptersError ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>章节目录加载失败</Text>
                    <Text style={[styles.statusSub, { color: glass.muted }]}>{chaptersError}</Text>
                    <Pressable
                      onPress={() => {
                        refreshChapterList.current = true;
                        setChaptersReloadTick((n) => n + 1);
                      }}
                      accessibilityRole="button"
                      style={[styles.retryBigBtn, { backgroundColor: glass.accent }]}
                    >
                      <RefreshIcon size={15} color="#FFFFFF" strokeWidth={2.2} />
                      <Text style={styles.retryBigBtnText}>重新加载目录</Text>
                    </Pressable>
                  </View>
                </View>
              ) : chapters.length === 0 ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>暂无可在线试读章节</Text>
                    <Text style={[styles.statusSub, { color: glass.muted }]}>
                      当前漫源未返回有效章节列表，可尝试切换其他漫源。
                    </Text>
                  </View>
                </View>
              ) : pagesLoading ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <ActivityIndicator size="large" color={glass.accent} />
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>
                      正在加载 {formatChapterName(activeChapter)}…
                    </Text>
                  </View>
                </View>
              ) : pagesError ? (
                <View style={styles.centerStatus}>
                  <View
                    style={[
                      styles.centerStatusCard,
                      getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                      webGlassBlur,
                      { borderColor: chromeRim },
                    ]}
                  >
                    <Text style={[styles.statusTitle, { color: glass.ink }]}>本话图片解析失败</Text>
                    <Text style={[styles.statusSub, { color: glass.muted }]}>{pagesError}</Text>
                    <Pressable
                      onPress={retryActivePages}
                      accessibilityRole="button"
                      style={[styles.retryBigBtn, { backgroundColor: glass.accent }]}
                    >
                      <RefreshIcon size={15} color="#FFFFFF" strokeWidth={2.2} />
                      <Text style={styles.retryBigBtnText}>重试本话</Text>
                    </Pressable>
                  </View>
                </View>
              ) : effectiveMode === 'webtoon' ? (
                <ScrollView
                  ref={webtoonScrollRef}
                  style={styles.canvasFlex}
                  onLayout={(ev) => {
                    webtoonViewportHeightRef.current = ev.nativeEvent.layout.height;
                  }}
                  onContentSizeChange={(_w, h) => {
                    webtoonContentHeightRef.current = h;
                  }}
                  contentContainerStyle={[
                    styles.webtoonScrollContent,
                    {
                      paddingTop: topSafePad + 64,
                      paddingBottom: bottomSafePad + 132,
                    },
                  ]}
                  onScroll={handleWebtoonScroll}
                  scrollEventThrottle={120}
                  showsVerticalScrollIndicator={false}
                >
                  <View
                    onLayout={handleWebtoonColumnLayout}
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
                          const y = ev.nativeEvent.layout.y;
                          pagePositionsRef.current[idx] = y;
                          const target = webtoonScrollTargetRef.current;
                          if (
                            restoreWebtoonPageRef.current === idx ||
                            (target?.pageIndex === idx && Math.abs(target.offset - y) >= 2)
                          ) {
                            restoreWebtoonPageRef.current = null;
                            scrollWebtoonToOffset(idx, y);
                          }
                        }}
                        style={styles.webtoonPageWrap}
                      >
                        {Platform.OS === 'web' ||
                        (idx >= currentPageIndex - NATIVE_STRIP_PAGES_BEFORE &&
                          idx <= currentPageIndex + NATIVE_STRIP_PAGES_AFTER) ? (
                          <ComicStreamPageImage
                            page={page}
                            pageNumber={idx + 1}
                            variant="webtoon"
                            theme={theme}
                            viewportHeight={height}
                            containerWidth={webtoonContainerWidth || webtoonEffectiveWidth}
                            current={idx === currentPageIndex}
                            onImageMeasured={handlePageMeasured}
                            onRetry={retryActivePages}
                            onCanvasTap={handleCanvasTap}
                          />
                        ) : (
                          <View
                            style={{
                              height: stripPageHeight(
                                webtoonContainerWidth || webtoonEffectiveWidth,
                                height,
                                stripPageRatio(page)
                              ),
                            }}
                          />
                        )}
                      </View>
                    ))}
                    {renderChapterEndBar()}
                  </View>
                </ScrollView>
              ) : (
                <View
                  style={[
                    styles.pagedStageRoot,
                    {
                      paddingTop: topSafePad + 58,
                      paddingBottom: bottomSafePad + 110,
                    },
                  ]}
                >
                  <View pointerEvents="box-none" style={styles.pagedTapOverlay}>
                    <Pressable
                      onPress={() => stepPage(prefs.direction === 'rtl' ? 1 : -1)}
                      accessibilityRole="button"
                      accessibilityLabel={prefs.direction === 'rtl' ? '下一页' : '上一页'}
                      style={styles.pagedTapEdge}
                    />
                    <Pressable
                      onPress={handleCanvasTap}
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

                  <View
                    pointerEvents="box-none"
                    style={styles.pagedImagesRow}
                    onLayout={(event) => setPagedAreaHeight(Math.round(event.nativeEvent.layout.height))}
                  >
                    {currentSpread?.displayOrderIndices.map((pageIdx) => {
                      const page = pages[pageIdx];
                      if (!page) return null;
                      return (
                        <View
                          key={`${activeChapter?.id ?? 'ch'}-sp-${pageIdx}`}
                          pointerEvents="box-none"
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
                            viewportHeight={pagedAreaHeight || Math.max(1, height - 180)}
                            containerWidth={width}
                            current
                            onImageMeasured={handlePageMeasured}
                            onRetry={retryActivePages}
                          />
                        </View>
                      );
                    })}
                  </View>

                  {isAtLastPage ? (
                    <View style={styles.pagedEndBarFloat}>{renderChapterEndBar()}</View>
                  ) : null}
                </View>
              )}
              </View>

              {/* Live Brightness Dimmer & Warm Amber Eye-Care Overlays (inside blur target so drawers blur dimmed comic accurately) */}
              {dimmerOpacity > 0 ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    { zIndex: 14, backgroundColor: `rgba(0, 0, 0, ${dimmerOpacity})` },
                  ]}
                />
              ) : null}
              {eyeCareOpacity > 0 ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      zIndex: 15,
                      backgroundColor: `rgba(255, 174, 72, ${eyeCareOpacity})`,
                    },
                    isWeb && ({ mixBlendMode: 'multiply' } as unknown as object),
                  ]}
                />
              ) : null}
            </FrostedBlurTarget>

            <FrostedBlurTargetContext.Provider value={comicBlurTargetRef}>
            {/* 1. Flush Edge-to-Edge Frosted Top Bar */}
            {chromeVisible ? (
              <View
                style={[
                  styles.topChrome,
                  getFrostedSurfaceStyle(glass, 'bar', isWeb) as object,
                  webGlassBlur,
                  nativeGlassBg,
                  {
                    borderBottomColor: chromeRim,
                    paddingTop: topSafePad,
                    overflow: 'hidden',
                  },
                ]}
              >
                <FrostedGlassBackdrop variant={glass.key} kind="bar" webStyleHandled />
                <FrostedGrainOverlay />
                <View style={styles.topChromeRow}>
                  <Pressable
                    onPress={onClose}
                    accessibilityRole="button"
                    accessibilityLabel="退出在线漫画阅读"
                    style={({ pressed }) => [
                      styles.topBackCircle,
                      pressed && { backgroundColor: glass.recessedBg },
                    ]}
                  >
                    <BackIcon size={19} color={glass.ink} strokeWidth={2.1} />
                  </Pressable>

                  <View style={styles.topCenterCopy}>
                    <Text style={[styles.topBookTitle, { color: glass.ink }]} numberOfLines={1}>
                      {book.title}
                    </Text>
                    <View style={styles.topSubtitleRow}>
                      <Text style={[styles.topChapterSub, { color: glass.muted }]} numberOfLines={1}>
                        {activeChapter ? formatChapterName(activeChapter) : '正在加载章节…'}
                      </Text>
                      {pages.length > 0 ? (
                        <Text style={[styles.topPageMini, { color: glass.muted }]} numberOfLines={1}>
                          · {pagePosition}
                        </Text>
                      ) : null}
                    </View>
                    {mangaDexCredit ? (
                      <Text style={[styles.topCredit, { color: glass.muted }]} numberOfLines={1}>
                        {mangaDexCredit}
                      </Text>
                    ) : null}
                  </View>

                  <View style={styles.topActionsRight}>
                    <Pressable
                      onPress={() => {
                        const nextSaver = !prefs.dataSaver;
                        updatePrefs({ dataSaver: nextSaver });
                        flashToast(nextSaver ? '已切省流加速画质' : '已切高清原画');
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={prefs.dataSaver ? '当前省流画质，点击切高清' : '当前高清画质，点击切省流'}
                      style={({ pressed }) => [
                        styles.qualityPillBtn,
                        { backgroundColor: glass.cardBg, borderColor: glass.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      <View
                        style={[
                          styles.qualityDot,
                          { backgroundColor: prefs.dataSaver ? glass.amber : glass.accent },
                        ]}
                      />
                      <Text style={[styles.qualityPillText, { color: glass.ink2 }, webNowrap]}>
                        {prefs.dataSaver ? '省流' : '高清'}
                      </Text>
                    </Pressable>

                    {onToggleFollow ? (
                      <Pressable
                        onPress={() => {
                          onToggleFollow();
                          flashToast(followed ? '已取消追漫' : '已加入追漫书架');
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: followed }}
                        accessibilityLabel={followed ? '已追漫，点击取消' : '加入追漫'}
                        style={({ pressed }) => [
                          styles.followBtn,
                          followed
                            ? {
                                backgroundColor: glass.cardBg,
                                borderColor: glass.accentBorder,
                                borderWidth: 1,
                              }
                            : [
                                { backgroundColor: glass.accent, borderWidth: 0 },
                                isWeb &&
                                  ({
                                    backgroundImage: glass.followGradient,
                                    boxShadow:
                                      '0 4px 12px rgba(27,118,85,0.28), inset 0 1px 0 rgba(255,255,255,0.35)',
                                  } as unknown as object),
                              ],
                          pressed && styles.pressed,
                        ]}
                      >
                        {followed ? (
                          <CheckIcon size={13} color={glass.accentBright} strokeWidth={2.4} />
                        ) : (
                          <PlusIcon size={13} color="#FFFFFF" strokeWidth={2.4} />
                        )}
                        <Text
                          style={[
                            styles.followBtnText,
                            { color: followed ? glass.accentBright : '#FFFFFF' },
                            webNowrap,
                          ]}
                        >
                          {followed ? '已追漫' : '追漫'}
                        </Text>
                      </Pressable>
                    ) : null}
                    <DesktopWindowButtons dark={glass.isDark} />
                  </View>
                </View>
              </View>
            ) : (
              <DesktopFloatingTitlebar dark={glass.isDark} overlay />
            )}

            {/* 2. Pure Immersive Frosted Corner HUD Pill */}
            {!chromeVisible && prefs.showCornerHud && !autoScrollActive ? (
              <Pressable
                onPress={() => setChromeVisible(true)}
                accessibilityRole="button"
                accessibilityLabel="呼出阅读工具栏"
                style={({ pressed }) => [
                  styles.cornerHudPill,
                  getFrostedSurfaceStyle(glass, 'corner', isWeb) as object,
                  webGlassBlur,
                  nativeGlassBg,
                  {
                    bottom: bottomSafePad + 14,
                    borderColor: chromeRim,
                    overflow: 'hidden',
                  },
                  pressed && styles.pressed,
                ]}
              >
                <FrostedGlassBackdrop variant={glass.key} kind="corner" borderRadius={999} webStyleHandled />
                <Text
                  numberOfLines={1}
                  style={[styles.cornerHudText, { color: glass.cornerInk, zIndex: 1 }, webNowrap]}
                >
                  {activeChapter ? formatChapterName(activeChapter) : book.title}
                  {pages.length > 0 ? ` · ${pagePosition}` : ''}
                </Text>
                <Text style={[styles.cornerHudSep, { color: glass.cornerInk, zIndex: 1 }]}>|</Text>
                <Text style={[styles.cornerHudClock, { color: glass.cornerInk, zIndex: 1 }, webNowrap]}>
                  {clockLabel}
                </Text>
              </Pressable>
            ) : null}

            {/* 3. Frosted Auto-Scroll Remote Pill Bar (Zero-Wrap!) */}
            {autoScrollActive ? (
              <View
                style={[
                  styles.autoScrollWrap,
                  { bottom: chromeVisible ? bottomSafePad + 124 : bottomSafePad + 18 },
                ]}
                pointerEvents="box-none"
              >
                <View
                  style={[
                    styles.autoScrollPill,
                    getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                    webGlassBlur,
                    nativeGlassBg,
                    { borderColor: chromeRim, overflow: 'hidden' },
                  ]}
                >
                  <FrostedGlassBackdrop variant={glass.key} kind="pill" borderRadius={999} webStyleHandled />
                  <FrostedGrainOverlay />
                  <View style={styles.autoScrollLead}>
                    <View
                      style={[
                        styles.autoScrollDot,
                        { backgroundColor: autoScrollPaused ? glass.amber : glass.accent },
                      ]}
                    />
                    <Text
                      numberOfLines={1}
                      style={[styles.autoScrollTitle, { color: glass.ink }, webNowrap]}
                    >
                      自动滚
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.autoScrollSpeedTrack,
                      { backgroundColor: glass.recessedBg, borderColor: glass.border },
                    ]}
                  >
                    {AUTO_SCROLL_SPEEDS.map((sp) => {
                      const active = autoScrollSpeed === sp.value;
                      return (
                        <Pressable
                          key={sp.label}
                          onPress={() => {
                            setAutoScrollSpeed(sp.value);
                            setAutoScrollPaused(false);
                          }}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          hitSlop={resolveTouchHitSlop(34)}
                          style={[
                            styles.autoScrollSpeedBtn,
                            active && {
                              backgroundColor: glass.segActiveBg,
                            },
                            active &&
                              isWeb &&
                              ({ boxShadow: glass.segActiveShadow } as unknown as object),
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.autoScrollSpeedText,
                              {
                                color: active ? glass.segActiveInk : glass.muted,
                                fontWeight: active ? '700' : '500',
                              },
                              webNowrap,
                            ]}
                          >
                            {sp.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  <Pressable
                    onPress={() => setAutoScrollPaused((p) => !p)}
                    accessibilityRole="button"
                    accessibilityLabel={autoScrollPaused ? '继续自动滚动' : '暂停自动滚动'}
                    hitSlop={resolveTouchHitSlop(36)}
                    style={({ pressed }) => [
                      styles.autoScrollIconBtn,
                      { backgroundColor: glass.cardBg, borderColor: appPalette.hairline },
                      pressed && styles.pressed,
                    ]}
                  >
                    {autoScrollPaused ? (
                      <PlayGlyphIcon color={glass.ink} />
                    ) : (
                      <PauseGlyphIcon color={glass.ink} />
                    )}
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      setAutoScrollActive(false);
                      setAutoScrollPaused(false);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="关闭自动滚动"
                    hitSlop={resolveTouchHitSlop(36)}
                    style={({ pressed }) => [
                      styles.autoScrollCloseBtn,
                      pressed && { backgroundColor: glass.recessedBg },
                    ]}
                  >
                    <CloseIcon size={14} color={glass.muted} />
                  </Pressable>
                </View>
              </View>
            ) : null}

            {/* Frosted Toast Pill */}
            {toastMessage ? (
              <View
                pointerEvents="none"
                style={[styles.toastWrap, { top: topSafePad + 68 }]}
              >
                <View
                  style={[
                    styles.toastPill,
                    getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                    webGlassBlur,
                    nativeGlassBg,
                    { borderColor: chromeRim, overflow: 'hidden' },
                  ]}
                >
                  <FrostedGlassBackdrop variant={glass.key} kind="pill" borderRadius={999} webStyleHandled />
                  <Text style={[styles.toastText, { color: glass.ink, zIndex: 1 }, webNowrap]}>
                    {toastMessage}
                  </Text>
                </View>
              </View>
            ) : null}

            {/* 4. Flush Edge-to-Edge Frosted Bottom Dock + Elevated Scrub Preview Card */}
            {chromeVisible ? (
              <View style={styles.bottomDockWrap} pointerEvents="box-none">
                {scrubbing && pages.length > 0 ? (
                  <View style={styles.scrubPreviewWrap} pointerEvents="none">
                    <View
                      style={[
                        styles.scrubPreviewCard,
                        getFrostedSurfaceStyle(glass, 'pill', isWeb) as object,
                        webGlassBlur,
                        nativeGlassBg,
                        { borderColor: chromeRim, overflow: 'hidden' },
                      ]}
                    >
                      <FrostedGlassBackdrop variant={glass.key} kind="pill" borderRadius={18} webStyleHandled />
                      <FrostedGrainOverlay />
                      <View
                        style={[
                          styles.scrubPreviewThumb,
                          { backgroundColor: glass.accent },
                          isWeb &&
                            ({
                              backgroundImage:
                                'linear-gradient(150deg, #5BB893 0%, #F4C078 100%)',
                            } as unknown as object),
                        ]}
                      />
                      <View style={styles.scrubPreviewCopy}>
                        <Text style={[styles.scrubPreviewTitle, { color: glass.ink }]}>
                          第 {currentPageIndex + 1} / {pages.length} 页
                        </Text>
                        <Text style={[styles.scrubPreviewSub, { color: glass.muted }]} numberOfLines={1}>
                          {activeChapter ? formatChapterName(activeChapter) : book.title} · {progressPct}%
                        </Text>
                      </View>
                    </View>
                  </View>
                ) : null}

                <View
                  style={[
                    styles.bottomChrome,
                    getFrostedSurfaceStyle(glass, 'bottom', isWeb) as object,
                    webGlassBlur,
                    nativeGlassBg,
                    {
                      borderTopColor: chromeRim,
                      paddingBottom: bottomSafePad + 10,
                      overflow: 'hidden',
                    },
                  ]}
                >
                  <FrostedGlassBackdrop variant={glass.key} kind="bottom" webStyleHandled />
                  <FrostedGrainOverlay />
                  <View style={styles.bottomChromeInner}>
                    {/* Row 1: Chapter Skip + Precision Glass Progress Track + Page Pill */}
                    <View style={styles.progressRow}>
                      <Pressable
                        onPress={() => hasPrevChapter && goToChapter(activeChapterIdx - 1)}
                        disabled={!hasPrevChapter}
                        accessibilityRole="button"
                        accessibilityLabel="上一话"
                        style={({ pressed }) => [
                          styles.chapterSkipBtn,
                          !hasPrevChapter && styles.inactive,
                          pressed && hasPrevChapter && { backgroundColor: glass.recessedBg },
                        ]}
                      >
                        <BackIcon size={13} color={glass.ink2} strokeWidth={2.1} />
                        <Text style={[styles.chapterSkipText, { color: glass.ink2 }, webNowrap]}>
                          上一话
                        </Text>
                      </Pressable>

                      <View style={styles.sliderCenterGroup}>
                        {renderRangeSlider({
                          value: pages.length > 0 ? currentPageIndex + 1 : 1,
                          min: 1,
                          max: Math.max(1, pages.length),
                          accentColor: glass.accent,
                          accessibilityLabel: '页码进度',
                          onStart: () => setScrubbing(true),
                          onEnd: () => setScrubbing(false),
                          onChange: (val) => goToPage(val - 1),
                        })}
                        <Pressable
                          onPress={() => setActivePanel('pages')}
                          disabled={pagesLoading || pages.length === 0}
                          accessibilityRole="button"
                          accessibilityLabel={
                            pages.length > 0
                              ? `打开跳页面板，当前第 ${currentPageIndex + 1} 页`
                              : '打开跳页面板'
                          }
                          style={({ pressed }) => [
                            styles.pageReadoutPill,
                            { backgroundColor: glass.cardBg, borderColor: glass.border },
                            pressed && styles.pressed,
                          ]}
                        >
                          <Text style={[styles.pageReadoutText, { color: glass.ink }, webNowrap]}>
                            {pagePosition}
                          </Text>
                        </Pressable>
                      </View>

                      <Pressable
                        onPress={() => hasNextChapter && goToChapter(activeChapterIdx + 1)}
                        disabled={!hasNextChapter}
                        accessibilityRole="button"
                        accessibilityLabel="下一话"
                        style={({ pressed }) => [
                          styles.chapterSkipBtn,
                          !hasNextChapter && styles.inactive,
                          pressed && hasNextChapter && { backgroundColor: glass.recessedBg },
                        ]}
                      >
                        <Text style={[styles.chapterSkipText, { color: glass.ink2 }, webNowrap]}>
                          下一话
                        </Text>
                        <ChevronIcon size={13} color={glass.ink2} strokeWidth={2.1} />
                      </Pressable>
                    </View>

                    {/* Row 2: 4 Balanced Frosted Action Tabs */}
                    <View style={styles.readingDock}>
                      {[
                        {
                          key: 'toc',
                          label: '目录',
                          accessibilityLabel: '打开漫画章节目录',
                          selected: activePanel === 'chapters',
                          icon: (color: string) => <TocListIcon size={19} color={color} />,
                          onPress: () =>
                            setActivePanel((p) => (p === 'chapters' ? null : 'chapters')),
                        },
                        {
                          key: 'autoscroll',
                          label: '自动滚',
                          accessibilityLabel: autoScrollActive ? '关闭自动滚动' : '开启自动滚动',
                          selected: autoScrollActive,
                          icon: (color: string) => <AutoScrollMouseIcon size={19} color={color} />,
                          onPress: toggleAutoScroll,
                        },
                        {
                          key: 'brightness',
                          label: '亮度',
                          accessibilityLabel: '打开亮度与磨砂画布面板',
                          selected: activePanel === 'brightness',
                          icon: (color: string) => <SunGlyphIcon size={19} color={color} />,
                          onPress: () =>
                            setActivePanel((p) => (p === 'brightness' ? null : 'brightness')),
                        },
                        {
                          key: 'settings',
                          label: '设置',
                          accessibilityLabel: '打开阅读模式与偏好设置',
                          selected: activePanel === 'settings',
                          icon: (color: string) => <SlidersGlyphIcon size={19} color={color} />,
                          onPress: () =>
                            setActivePanel((p) => (p === 'settings' ? null : 'settings')),
                        },
                      ].map((tab) => {
                        const fg = tab.selected ? glass.accentBright : glass.ink2;
                        return (
                          <Pressable
                            key={tab.key}
                            onPress={tab.onPress}
                            accessibilityRole="button"
                            accessibilityState={{ selected: tab.selected }}
                            accessibilityLabel={tab.accessibilityLabel}
                            style={({ pressed }) => [
                              styles.dockTab,
                              tab.selected && { backgroundColor: glass.accentSoft },
                              pressed && !tab.selected && { backgroundColor: glass.recessedBg },
                            ]}
                          >
                            {tab.icon(fg)}
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.dockTabLabel,
                                { color: fg, fontWeight: tab.selected ? '700' : '500' },
                                webNowrap,
                              ]}
                            >
                              {tab.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                </View>
              </View>
            ) : null}

            {/* 5. Frosted Glass TOC Drawer */}
            {activePanel === 'chapters' ? (
              <View style={[styles.drawerBackdropWrap, isWide && styles.drawerBackdropSide]}>
                <Pressable
                  onPress={() => setActivePanel(null)}
                  accessibilityRole="button"
                  accessibilityLabel="关闭章节目录"
                  style={[StyleSheet.absoluteFill, { backgroundColor: glass.backdrop }]}
                />
                <View
                  accessibilityViewIsModal
                  style={[
                    styles.frostedDrawerSheet,
                    isWide ? styles.frostedDrawerSide : styles.frostedDrawerBottom,
                    getFrostedSurfaceStyle(glass, isWide ? 'sideDrawer' : 'drawer', isWeb) as object,
                    webGlassBlur,
                    nativeGlassBg,
                    {
                      borderColor: chromeRim,
                      paddingTop: isWide ? topSafePad + 16 : 12,
                      paddingBottom: bottomSafePad + 16,
                    },
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant={glass.key}
                    kind={isWide ? 'sideDrawer' : 'drawer'}
                    borderTopLeftRadius={isWide ? 24 : 28}
                    borderTopRightRadius={isWide ? 0 : 28}
                    borderBottomLeftRadius={isWide ? 24 : 0}
                    webStyleHandled
                  />
                  <FrostedGrainOverlay />
                  {!isWide ? (
                    <View style={[styles.drawerHandle, { backgroundColor: glass.ink }]} />
                  ) : null}

                  <View style={styles.tocHeader}>
                    <View style={styles.tocHeaderLead}>
                      <View
                        style={[
                          styles.tocCoverThumb,
                          { borderColor: glass.border, backgroundColor: glass.accent },
                          isWeb &&
                            ({
                              backgroundImage:
                                'linear-gradient(145deg, #25916A 0%, #E7A857 100%)',
                            } as unknown as object),
                        ]}
                      >
                        {book.coverUrl ? (
                          <Image
                            source={(() => {
                              const uri = isWeb
                                ? resolveComicImageUrlForWeb(book.coverUrl) || book.coverUrl
                                : book.coverUrl;
                              const headers = isWeb ? undefined : getComicImageHeaders(book.coverUrl);
                              return headers ? { uri, headers } : { uri };
                            })()}
                            resizeMode="cover"
                            style={StyleSheet.absoluteFill}
                          />
                        ) : (
                          <BookEmblemIcon color="#FFFFFF" />
                        )}
                      </View>
                      <View style={styles.tocTitleWrap}>
                        <View style={styles.tocTitleLine}>
                          <Text numberOfLines={1} style={[styles.tocTitle, { color: glass.ink }]}>
                            {book.title}
                          </Text>
                          <View style={[styles.tocStatusPill, { backgroundColor: glass.accentSoft }]}>
                            <Text style={[styles.tocStatusPillText, { color: glass.accentBright }, webNowrap]}>
                              流式在线
                            </Text>
                          </View>
                        </View>
                        <Text numberOfLines={1} style={[styles.tocSubline, { color: glass.muted }]}>
                          共 {chapters.length} 话{hasMoreChapters ? '+' : ''} · 在线按需加载，零本地占用
                        </Text>
                      </View>
                    </View>

                    <Pressable
                      onPress={() => setActivePanel(null)}
                      accessibilityRole="button"
                      accessibilityLabel="关闭目录"
                      style={({ pressed }) => [
                        styles.drawerCloseCircle,
                        { backgroundColor: glass.cardBg, borderColor: glass.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      <CloseIcon size={15} color={glass.ink} />
                    </Pressable>
                  </View>

                  {/* Search + Order + Grid/List View Toggle */}
                  <View style={styles.tocControlsRow}>
                    <View
                      style={[
                        styles.tocSearchBox,
                        { backgroundColor: glass.recessedBg, borderColor: glass.border },
                      ]}
                    >
                      <SearchIcon size={14} color={glass.muted} strokeWidth={2} />
                      <TextInput
                        value={tocSearch}
                        onChangeText={setTocSearch}
                        placeholder="搜索话数或标题…"
                        placeholderTextColor={glass.muted}
                        style={[styles.tocSearchInput, { color: glass.ink }]}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      {tocSearch.length > 0 ? (
                        <Pressable onPress={() => setTocSearch('')} hitSlop={6} accessibilityRole="button">
                          <Text style={[styles.tocClearText, { color: glass.muted }]}>清空</Text>
                        </Pressable>
                      ) : null}
                    </View>

                    <Pressable
                      onPress={() => setTocOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
                      accessibilityRole="button"
                      accessibilityLabel={tocOrder === 'asc' ? '切换倒序' : '切换正序'}
                      style={({ pressed }) => [
                        styles.tocToolBtn,
                        { backgroundColor: glass.cardBg, borderColor: glass.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      <SortIcon order={tocOrder} color={glass.ink2} />
                      <Text style={[styles.tocToolBtnText, { color: glass.ink2 }, webNowrap]}>
                        {tocOrder === 'asc' ? '正序' : '倒序'}
                      </Text>
                    </Pressable>

                    <Pressable
                      onPress={() => setTocViewMode((v) => (v === 'grid' ? 'list' : 'grid'))}
                      accessibilityRole="button"
                      accessibilityLabel={tocViewMode === 'grid' ? '切换列表视图' : '切换宫格视图'}
                      style={({ pressed }) => [
                        styles.tocIconSquareBtn,
                        { backgroundColor: glass.cardBg, borderColor: glass.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      {tocViewMode === 'grid' ? (
                        <TocListIcon size={15} color={glass.ink2} />
                      ) : (
                        <PageGridIcon color={glass.ink2} />
                      )}
                    </Pressable>
                  </View>

                  {/* Range Filter Chips + Locate Current */}
                  {tocRangeBuckets.length > 0 ? (
                    <View style={styles.tocRangeRow}>
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={styles.tocRangeScroll}
                        style={styles.tocRangeFlex}
                      >
                        {tocRangeBuckets.map((bucket) => {
                          const active = tocRangeKey === bucket.key;
                          return (
                            <Pressable
                              key={bucket.key}
                              onPress={() => setTocRangeKey(bucket.key)}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              style={[
                                styles.tocRangeChip,
                                active
                                  ? {
                                      backgroundColor: glass.accentSoft,
                                      borderColor: glass.accentBorder,
                                    }
                                  : {
                                      backgroundColor: glass.cardBg,
                                      borderColor: glass.border,
                                    },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.tocRangeChipText,
                                  {
                                    color: active ? glass.accentBright : glass.ink2,
                                    fontWeight: active ? '700' : '500',
                                  },
                                  webNowrap,
                                ]}
                              >
                                {bucket.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </ScrollView>

                      <Pressable
                        onPress={locateCurrentChapter}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.locateBtn, pressed && styles.pressed]}
                      >
                        <Text style={[styles.locateBtnText, { color: glass.accentBright }, webNowrap]}>
                          定位当前
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  <ScrollView
                    ref={tocScrollRef}
                    style={styles.tocList}
                    contentContainerStyle={[
                      styles.tocListContent,
                      tocViewMode === 'grid' && styles.tocGridWrap,
                    ]}
                    showsVerticalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                  >
                    {filteredTocChapters.length === 0 ? (
                      <Text style={[styles.statusSub, { color: glass.muted, width: '100%', paddingVertical: 20 }]}>
                        {chaptersLoading
                          ? '正在加载章节…'
                          : tocSearch.trim()
                            ? '没有匹配的已载入章节'
                            : '暂无可读章节'}
                      </Text>
                    ) : null}

                    {filteredTocChapters.map(({ chapter, idx }) => {
                      const isCurrent = idx === activeChapterIdx;
                      const label = formatChapterName(chapter);
                      if (tocViewMode === 'grid') {
                        return (
                          <Pressable
                            key={`${chapter.id}-${idx}`}
                            onPress={() => goToChapter(idx)}
                            accessibilityRole="button"
                            accessibilityState={{ selected: isCurrent }}
                            style={({ pressed }) => [
                              styles.tocGridCell,
                              isCurrent
                                ? {
                                    backgroundColor: glass.accentSoft,
                                    borderColor: glass.accentBorder,
                                    borderWidth: 1.5,
                                  }
                                : {
                                    backgroundColor: glass.cardBg,
                                    borderColor: glass.border,
                                    borderWidth: 1,
                                  },
                              pressed && { opacity: 0.78 },
                            ]}
                          >
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.tocGridCellText,
                                {
                                  color: isCurrent ? glass.accentBright : glass.ink,
                                  fontWeight: isCurrent ? '700' : '500',
                                },
                              ]}
                            >
                              {label}
                            </Text>
                          </Pressable>
                        );
                      }
                      return (
                        <Pressable
                          key={`${chapter.id}-${idx}`}
                          onPress={() => goToChapter(idx)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isCurrent }}
                          style={({ pressed }) => [
                            styles.tocRow,
                            isCurrent
                              ? {
                                  backgroundColor: glass.accentSoft,
                                  borderColor: glass.accentBorder,
                                  borderWidth: 1.5,
                                }
                              : {
                                  backgroundColor: glass.cardBg,
                                  borderColor: glass.border,
                                  borderWidth: 1,
                                },
                            pressed && { opacity: 0.78 },
                          ]}
                        >
                          <Text
                            style={[
                              styles.tocRowTitle,
                              {
                                color: isCurrent ? glass.accentBright : glass.ink,
                                fontWeight: isCurrent ? '700' : '500',
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {label}
                          </Text>
                          {isCurrent ? (
                            <CheckIcon size={15} color={glass.accentBright} strokeWidth={2.4} />
                          ) : null}
                        </Pressable>
                      );
                    })}

                    {loadMoreChaptersError ? (
                      <Text
                        accessibilityRole="alert"
                        style={[styles.statusSub, { color: glass.amber, width: '100%' }]}
                      >
                        {loadMoreChaptersError}
                      </Text>
                    ) : null}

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
                          { borderColor: glass.border, backgroundColor: glass.cardBg },
                          pressed && { opacity: 0.75 },
                        ]}
                      >
                        {loadingMoreChapters ? (
                          <ActivityIndicator size="small" color={glass.accent} />
                        ) : (
                          <Text style={[styles.loadMoreChaptersText, { color: glass.accentBright }]}>
                            {loadMoreChaptersError ? '重试加载后续章节' : '加载更多章节'}
                          </Text>
                        )}
                      </Pressable>
                    ) : null}
                  </ScrollView>
                </View>
              </View>
            ) : null}

            {/* 6. Frosted Glass Brightness & Eye-Care Drawer */}
            {activePanel === 'brightness' ? (
              <View style={[styles.drawerBackdropWrap, isWide && styles.drawerBackdropSide]}>
                <Pressable
                  onPress={() => setActivePanel(null)}
                  accessibilityRole="button"
                  accessibilityLabel="关闭亮度与护眼面板"
                  style={[StyleSheet.absoluteFill, { backgroundColor: glass.backdrop }]}
                />
                <View
                  accessibilityViewIsModal
                  style={[
                    styles.frostedDrawerSheet,
                    isWide ? styles.frostedDrawerSideCompact : styles.frostedDrawerBottomAuto,
                    getFrostedSurfaceStyle(glass, isWide ? 'sideDrawer' : 'drawer', isWeb) as object,
                    webGlassBlur,
                    nativeGlassBg,
                    {
                      borderColor: chromeRim,
                      paddingTop: isWide ? topSafePad + 16 : 12,
                      paddingBottom: bottomSafePad + 20,
                    },
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant={glass.key}
                    kind={isWide ? 'sideDrawer' : 'drawer'}
                    borderTopLeftRadius={isWide ? 24 : 28}
                    borderTopRightRadius={isWide ? 0 : 28}
                    borderBottomLeftRadius={isWide ? 24 : 0}
                    webStyleHandled
                  />
                  <FrostedGrainOverlay />
                  {!isWide ? (
                    <View style={[styles.drawerHandle, { backgroundColor: glass.ink }]} />
                  ) : null}

                  <View style={styles.drawerHeader}>
                    <View style={styles.drawerHeaderCopy}>
                      <Text style={[styles.drawerTitle, { color: glass.ink }]}>亮度与磨砂画布</Text>
                      <Text style={[styles.drawerSub, { color: glass.muted }]}>
                        默认朝霞浅色磨砂，随时一键切暖纸或暗夜
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setActivePanel(null)}
                      accessibilityRole="button"
                      accessibilityLabel="关闭亮度设置"
                      style={({ pressed }) => [
                        styles.drawerCloseCircle,
                        { backgroundColor: glass.cardBg, borderColor: glass.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      <CloseIcon size={15} color={glass.ink} />
                    </Pressable>
                  </View>

                  {/* 3 Atmosphere Preset Buttons */}
                  <ScrollView
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ gap: 14 }}
                  >
                  <View style={styles.presetGrid3}>
                    {(
                      [
                        {
                          key: 'day',
                          label: '朝霞浅白',
                          icon: (c: string) => <SunGlyphIcon size={14} color={c} />,
                        },
                        {
                          key: 'warm',
                          label: '暖纸护眼',
                          icon: (c: string) => <ShieldGlyphIcon size={14} color={c} />,
                        },
                        {
                          key: 'night',
                          label: '暗夜防眩',
                          icon: (c: string) => <MoonGlyphIcon size={14} color={c} />,
                        },
                      ] as const
                    ).map((preset) => {
                      const active = activeAtmosphereKey === preset.key;
                      const fg = active ? glass.accentBright : glass.ink2;
                      return (
                        <Pressable
                          key={preset.key}
                          onPress={() => applyAtmospherePreset(preset.key)}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          style={({ pressed }) => [
                            styles.atmosphereBtn,
                            active
                              ? {
                                  backgroundColor: glass.accentSoft,
                                  borderColor: glass.accentBorder,
                                  borderWidth: 1.5,
                                }
                              : {
                                  backgroundColor: glass.cardBg,
                                  borderColor: glass.border,
                                  borderWidth: 1,
                                },
                            pressed && styles.pressed,
                          ]}
                        >
                          {preset.icon(fg)}
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.atmosphereBtnText,
                              { color: fg, fontWeight: active ? '700' : '600' },
                              webNowrap,
                            ]}
                          >
                            {preset.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {/* Frosted Sliders Well */}
                  <View
                    style={[
                      styles.frostedWellCard,
                      { backgroundColor: glass.cardBg, borderColor: glass.border },
                    ]}
                  >
                    <View style={styles.sliderSection}>
                      <View style={styles.sliderLabelRow}>
                        <Text style={[styles.sliderLabel, { color: glass.ink2 }]}>画面亮度</Text>
                        <Text style={[styles.sliderVal, { color: glass.ink }]}>
                          {prefs.brightness}%
                        </Text>
                      </View>
                      <View style={styles.sliderInputRow}>
                        <MoonGlyphIcon size={15} color={glass.muted} />
                        {renderRangeSlider({
                          value: prefs.brightness,
                          min: 40,
                          max: 100,
                          accentColor: glass.accent,
                          accessibilityLabel: '画面亮度',
                          onChange: (val) => updatePrefs({ brightness: clampComicBrightness(val) }),
                        })}
                        <SunGlyphIcon size={16} color={glass.ink} />
                      </View>
                    </View>

                    <View style={[styles.wellDivider, { backgroundColor: glass.border }]} />

                    <View style={styles.sliderSection}>
                      <View style={styles.sliderLabelRow}>
                        <Text style={[styles.sliderLabel, { color: glass.ink2 }]}>暖黄滤蓝光</Text>
                        <Text style={[styles.sliderVal, { color: glass.amber }]}>
                          {prefs.eyeCare}%
                        </Text>
                      </View>
                      <View style={styles.sliderInputRow}>
                        <ShieldGlyphIcon size={15} color={glass.muted} />
                        {renderRangeSlider({
                          value: prefs.eyeCare,
                          min: 0,
                          max: 45,
                          accentColor: glass.amber,
                          accessibilityLabel: '暖黄滤蓝光强度',
                          onChange: (val) => updatePrefs({ eyeCare: clampComicEyeCare(val) }),
                        })}
                        <ShieldGlyphIcon size={16} color={glass.amber} />
                      </View>
                    </View>
                  </View>

                  {/* Visual 3-Swatch Canvas Theme Cards (Light First!) */}
                  <View style={styles.drawerSection}>
                    <Text style={[styles.sectionEyebrow, { color: glass.muted }]}>
                      磨砂玻璃与画布主题
                    </Text>
                    <View style={styles.presetGrid3}>
                      {(
                        [
                          {
                            key: 'paper',
                            label: '朝霞浅白',
                            swatchBg: '#FAF8F2',
                            swatchBorder: 'rgba(0,0,0,0.10)',
                            bar1: 'rgba(30,58,47,0.26)',
                            bar2: 'rgba(27,118,85,0.82)',
                          },
                          {
                            key: 'gray',
                            label: '影灰磨砂',
                            swatchBg: '#272D35',
                            swatchBorder: 'rgba(255,255,255,0.16)',
                            bar1: 'rgba(255,255,255,0.32)',
                            bar2: 'rgba(255,255,255,0.20)',
                          },
                          {
                            key: 'dark',
                            label: '暗夜磨砂',
                            swatchBg: '#0A0D10',
                            swatchBorder: 'rgba(255,255,255,0.16)',
                            bar1: 'rgba(255,255,255,0.26)',
                            bar2: 'rgba(46,164,120,0.85)',
                          },
                        ] as const
                      ).map((sw) => {
                        const active = prefs.canvasTheme === sw.key;
                        return (
                          <Pressable
                            key={sw.key}
                            onPress={() => updatePrefs({ canvasTheme: sw.key })}
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            style={({ pressed }) => [
                              styles.themeSwatchCard,
                              active
                                ? {
                                    backgroundColor: glass.accentSoft,
                                    borderColor: glass.accentBorder,
                                    borderWidth: 1.5,
                                  }
                                : {
                                    backgroundColor: glass.cardBg,
                                    borderColor: glass.border,
                                    borderWidth: 1,
                                  },
                              pressed && styles.pressed,
                            ]}
                          >
                            <View
                              style={[
                                styles.themeSwatchPreview,
                                { backgroundColor: sw.swatchBg, borderColor: sw.swatchBorder },
                              ]}
                            >
                              <View style={[styles.swatchBarLong, { backgroundColor: sw.bar1 }]} />
                              <View style={[styles.swatchBarShort, { backgroundColor: sw.bar2 }]} />
                            </View>
                            <Text
                              style={[
                                styles.themeSwatchLabel,
                                {
                                  color: active ? glass.accentBright : glass.ink,
                                  fontWeight: active ? '700' : '500',
                                },
                              ]}
                            >
                              {sw.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                  </ScrollView>
                </View>
              </View>
            ) : null}

            {/* 7. Frosted Glass Reader Settings Drawer (outer View hosts real blur; ScrollView scrolls cleanly inside!) */}
            {activePanel === 'settings' ? (
              <View style={[styles.drawerBackdropWrap, isWide && styles.drawerBackdropSide]}>
                <Pressable
                  onPress={() => setActivePanel(null)}
                  accessibilityRole="button"
                  accessibilityLabel="收起阅读设置"
                  style={[StyleSheet.absoluteFill, { backgroundColor: glass.backdrop }]}
                />
                <View
                  accessibilityViewIsModal
                  style={[
                    styles.frostedDrawerSheet,
                    styles.settingsDrawerOuter,
                    isWide ? styles.frostedDrawerSideCompact : styles.frostedDrawerBottomAuto,
                    getFrostedSurfaceStyle(glass, isWide ? 'sideDrawer' : 'drawer', isWeb) as object,
                    webGlassBlur,
                    nativeGlassBg,
                    { borderColor: chromeRim },
                  ]}
                >
                  <FrostedGlassBackdrop
                    variant={glass.key}
                    kind={isWide ? 'sideDrawer' : 'drawer'}
                    borderTopLeftRadius={isWide ? 24 : 28}
                    borderTopRightRadius={isWide ? 0 : 28}
                    borderBottomLeftRadius={isWide ? 24 : 0}
                    webStyleHandled
                  />
                  <FrostedGrainOverlay />
                  <ScrollView
                    style={styles.settingsScrollFlex}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={[
                      styles.settingsScrollContent,
                      {
                        paddingTop: isWide ? topSafePad + 16 : 12,
                        paddingBottom: bottomSafePad + 20,
                      },
                    ]}
                  >
                    {!isWide ? (
                      <View style={[styles.drawerHandle, { backgroundColor: glass.ink }]} />
                    ) : null}

                  <View style={styles.drawerHeader}>
                    <View style={styles.drawerHeaderCopy}>
                      <Text style={[styles.drawerTitle, { color: glass.ink }]}>阅读模式与偏好</Text>
                      <Text style={[styles.drawerSub, { color: glass.muted }]}>
                        按漫画类型自由切换条漫 / 日漫翻页
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setActivePanel(null)}
                      accessibilityRole="button"
                      accessibilityLabel="关闭设置"
                      style={({ pressed }) => [
                        styles.drawerCloseCircle,
                        { backgroundColor: glass.cardBg, borderColor: glass.border },
                        pressed && styles.pressed,
                      ]}
                    >
                      <CloseIcon size={15} color={glass.ink} />
                    </Pressable>
                  </View>

                  {/* 4 Visual Schematic Mode Cards */}
                  <View style={styles.drawerSection}>
                    <Text style={[styles.sectionEyebrow, { color: glass.muted }]}>阅读模式</Text>
                    <View style={styles.modeGrid4}>
                      {[
                        {
                          key: 'webtoon',
                          label: '条漫',
                          active: prefs.mode === 'webtoon',
                          icon: (c: string) => <ModeWebtoonIcon color={c} />,
                          onPress: () => updatePrefs({ mode: 'webtoon' }),
                        },
                        {
                          key: 'rtl',
                          label: '日漫 RTL',
                          active: prefs.mode === 'single' && prefs.direction === 'rtl',
                          icon: (c: string) => <ModeRtlIcon color={c} />,
                          onPress: () => updatePrefs({ mode: 'single', direction: 'rtl' }),
                        },
                        {
                          key: 'ltr',
                          label: '单页 LTR',
                          active: prefs.mode === 'single' && prefs.direction === 'ltr',
                          icon: (c: string) => <ModeLtrIcon color={c} />,
                          onPress: () => updatePrefs({ mode: 'single', direction: 'ltr' }),
                        },
                        {
                          key: 'spread',
                          label: '双页',
                          active: prefs.mode === 'spread',
                          icon: (c: string) => <ModeSpreadIcon color={c} />,
                          onPress: () => {
                            if (!isWide) {
                              flashToast('宽屏或横屏时自动展开双页对开');
                            }
                            updatePrefs({ mode: 'spread' });
                          },
                        },
                      ].map((opt) => {
                        const fg = opt.active ? glass.accentBright : glass.ink2;
                        return (
                          <Pressable
                            key={opt.key}
                            onPress={opt.onPress}
                            accessibilityRole="button"
                            accessibilityState={{ selected: opt.active }}
                            style={({ pressed }) => [
                              styles.modeCard,
                              opt.active
                                ? {
                                    backgroundColor: glass.accentSoft,
                                    borderColor: glass.accentBorder,
                                    borderWidth: 1.5,
                                  }
                                : {
                                    backgroundColor: glass.cardBg,
                                    borderColor: glass.border,
                                    borderWidth: 1,
                                  },
                              pressed && styles.pressed,
                            ]}
                          >
                            {opt.icon(fg)}
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.modeCardLabel,
                                { color: fg, fontWeight: opt.active ? '700' : '500' },
                                webNowrap,
                              ]}
                            >
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {/* Strip Width Crystal-White iOS Segmented Control */}
                  {effectiveMode === 'webtoon' ? (
                    <View style={styles.drawerSection}>
                      <Text style={[styles.sectionEyebrow, { color: glass.muted }]}>
                        条漫版面宽度
                      </Text>
                      <View
                        style={[
                          styles.segTrack3,
                          { backgroundColor: glass.recessedBg, borderColor: glass.border },
                        ]}
                      >
                        {WEBTOON_WIDTH_PRESETS.map((preset) => {
                          const active =
                            preset.value === 0
                              ? prefs.webtoonMaxWidth === 0
                              : preset.key === 'compact'
                                ? prefs.webtoonMaxWidth > 0 && prefs.webtoonMaxWidth <= 760
                                : prefs.webtoonMaxWidth > 760;
                          return (
                            <Pressable
                              key={preset.key}
                              onPress={() => updatePrefs({ webtoonMaxWidth: preset.value })}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              style={[
                                styles.segBtn3,
                                active && { backgroundColor: glass.segActiveBg },
                                active &&
                                  isWeb &&
                                  ({ boxShadow: glass.segActiveShadow } as unknown as object),
                              ]}
                            >
                              <View
                                style={[
                                  styles.widthSchematicBox,
                                  {
                                    width: preset.boxWidth,
                                    borderColor: active ? glass.segActiveInk : glass.muted,
                                  },
                                ]}
                              />
                              <Text
                                numberOfLines={1}
                                style={[
                                  styles.segBtnText,
                                  {
                                    color: active ? glass.segActiveInk : glass.muted,
                                    fontWeight: active ? '700' : '500',
                                  },
                                  webNowrap,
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

                  {/* Grouped Frosted Preference Card */}
                  <View
                    style={[
                      styles.frostedWellCard,
                      { backgroundColor: glass.cardBg, borderColor: glass.border, padding: 0 },
                    ]}
                  >
                    <View style={styles.prefRow}>
                      <View style={styles.prefCopy}>
                        <Text style={[styles.prefTitle, { color: glass.ink }]}>图片画质</Text>
                        <Text style={[styles.prefSub, { color: glass.muted }]}>
                          弱网可切换省流，首图秒开
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.miniSegTrack,
                          { backgroundColor: glass.recessedBg, borderColor: glass.border },
                        ]}
                      >
                        <Pressable
                          onPress={() => updatePrefs({ dataSaver: false })}
                          accessibilityRole="button"
                          accessibilityState={{ selected: !prefs.dataSaver }}
                          style={[
                            styles.miniSegBtn,
                            !prefs.dataSaver && { backgroundColor: glass.segActiveBg },
                            !prefs.dataSaver &&
                              isWeb &&
                              ({ boxShadow: glass.segActiveShadow } as unknown as object),
                          ]}
                        >
                          <Text
                            style={[
                              styles.miniSegText,
                              {
                                color: !prefs.dataSaver ? glass.segActiveInk : glass.muted,
                                fontWeight: !prefs.dataSaver ? '700' : '500',
                              },
                              webNowrap,
                            ]}
                          >
                            高清
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => updatePrefs({ dataSaver: true })}
                          accessibilityRole="button"
                          accessibilityState={{ selected: prefs.dataSaver }}
                          style={[
                            styles.miniSegBtn,
                            prefs.dataSaver && { backgroundColor: glass.segActiveBg },
                            prefs.dataSaver &&
                              isWeb &&
                              ({ boxShadow: glass.segActiveShadow } as unknown as object),
                          ]}
                        >
                          <Text
                            style={[
                              styles.miniSegText,
                              {
                                color: prefs.dataSaver ? glass.segActiveInk : glass.muted,
                                fontWeight: prefs.dataSaver ? '700' : '500',
                              },
                              webNowrap,
                            ]}
                          >
                            省流
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <View style={[styles.wellDivider, { backgroundColor: glass.border }]} />

                    <View style={styles.prefRow}>
                      <View style={styles.prefCopy}>
                        <Text style={[styles.prefTitle, { color: glass.ink }]}>
                          自动预热下一话
                        </Text>
                        <Text style={[styles.prefSub, { color: glass.muted }]}>
                          滑到话末 70% 时静默预载下一话图链
                        </Text>
                      </View>
                      <FrostedSwitch
                        value={prefs.autoNextChapter}
                        onToggle={() =>
                          updatePrefs({ autoNextChapter: !prefs.autoNextChapter })
                        }
                        accessibilityLabel="自动预热下一话"
                        glass={glass}
                      />
                    </View>

                    <View style={[styles.wellDivider, { backgroundColor: glass.border }]} />

                    <View style={styles.prefRow}>
                      <View style={styles.prefCopy}>
                        <Text style={[styles.prefTitle, { color: glass.ink }]}>
                          沉浸态显示右下角微标
                        </Text>
                        <Text style={[styles.prefSub, { color: glass.muted }]}>
                          隐藏栏位后仅留一颗磨砂微浮标
                        </Text>
                      </View>
                      <FrostedSwitch
                        value={prefs.showCornerHud}
                        onToggle={() =>
                          updatePrefs({ showCornerHud: !prefs.showCornerHud })
                        }
                        accessibilityLabel="沉浸态显示右下角微标"
                        glass={glass}
                      />
                    </View>
                  </View>
                  </ScrollView>
                </View>
              </View>
            ) : null}

            {/* 8. Frosted Page Thumbnail Navigator */}
            {activePanel === 'pages' && pages.length > 0 ? (
              <ComicPageNavigator
                pages={pages}
                currentPageIndex={currentPageIndex}
                theme={{ ...theme, glass }}
                wide={isWide}
                topInset={topSafePad}
                bottomInset={bottomSafePad}
                onSelectPage={(pageIndex) => {
                  goToPage(pageIndex);
                  setActivePanel(null);
                }}
                onClose={() => setActivePanel(null)}
              />
            ) : null}
            </FrostedBlurTargetContext.Provider>
          </View>
        </View>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  readerBackdrop: {
    flex: 1,
    alignItems: 'center',
  },
  readerRoot: {
    flex: 1,
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
  },
  canvasFlex: {
    flex: 1,
    minHeight: 0,
  },
  centerStatus: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 10,
  },
  centerStatusCard: {
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 24,
    paddingVertical: 22,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    maxWidth: 380,
    width: '100%',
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
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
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
    minHeight: 0,
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    zIndex: 8,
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
    borderRadius: 14,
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
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  pageRetryBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },

  // End-of-chapter Frosted Banner
  endChapterBar: {
    marginHorizontal: 14,
    marginTop: 22,
    marginBottom: 12,
    borderRadius: 18,
    borderWidth: 1,
    padding: 15,
    gap: 11,
    overflow: 'hidden',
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
    minHeight: 44,
    minWidth: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexShrink: 0,
  },
  endChapterSecondaryText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  endChapterPrimaryBtn: {
    flex: 1,
    minWidth: 44,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 15,
    paddingVertical: 10,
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

  // 1. Flush Frosted Top Bar
  topChrome: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
    borderBottomWidth: 1,
    alignItems: 'center',
    overflow: 'hidden',
  },
  topChromeRow: {
    width: '100%',
    maxWidth: 1120,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 9,
  },
  topBackCircle: {
    width: 44,
    height: 44,
    borderRadius: 999,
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
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  topSubtitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  topChapterSub: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  topPageMini: {
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  topCredit: {
    fontSize: 12,
    lineHeight: 16,
  },
  topActionsRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  qualityPillBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  qualityDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  qualityPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  followBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 10,
    borderRadius: 999,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  followBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },

  // 2. Immersive Frosted Corner HUD Pill
  cornerHudPill: {
    position: 'absolute',
    right: 12,
    zIndex: 25,
    maxWidth: '78%',
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  cornerHudText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  cornerHudSep: {
    fontSize: 12,
    opacity: 0.35,
  },
  cornerHudClock: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    opacity: 0.78,
    flexShrink: 0,
  },

  // 3. Auto-Scroll Frosted Remote Pill (Zero Wrap)
  autoScrollWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 34,
    alignItems: 'center',
    paddingHorizontal: 10,
  },
  autoScrollPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    overflow: 'hidden',
  },
  autoScrollLead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 4,
    flexShrink: 0,
  },
  autoScrollDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  autoScrollTitle: {
    fontSize: 12,
    fontWeight: '700',
  },
  autoScrollSpeedTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 999,
    borderWidth: 1,
    padding: 2,
    flexShrink: 0,
  },
  autoScrollSpeedBtn: {
    minHeight: 34,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  autoScrollSpeedText: {
    fontSize: 12,
  },
  autoScrollIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  autoScrollCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },

  // Frosted Toast Pill
  toastWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 52,
    alignItems: 'center',
  },
  toastPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  toastText: {
    fontSize: 12,
    fontWeight: '600',
  },

  // 4. Flush Frosted Bottom Dock + Scrub Preview
  bottomDockWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 30,
  },
  scrubPreviewWrap: {
    alignItems: 'center',
    paddingBottom: 10,
  },
  scrubPreviewCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    maxWidth: 280,
    overflow: 'hidden',
  },
  scrubPreviewThumb: {
    width: 26,
    height: 36,
    borderRadius: 6,
    flexShrink: 0,
  },
  scrubPreviewCopy: {
    minWidth: 0,
    gap: 2,
  },
  scrubPreviewTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  scrubPreviewSub: {
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  bottomChrome: {
    borderTopWidth: 1,
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 10,
    overflow: 'hidden',
  },
  bottomChromeInner: {
    width: '100%',
    maxWidth: 780,
    gap: 8,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  chapterSkipBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 10,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    flexShrink: 0,
  },
  chapterSkipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  sliderCenterGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 2,
  },
  pageReadoutPill: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pageReadoutText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  scrubTrackHit: {
    flex: 1,
    minWidth: 24,
    minHeight: 44,
    justifyContent: 'center',
  },
  scrubTrackBg: {
    height: 6,
    borderRadius: 999,
  },
  scrubTrackFill: {
    height: '100%',
    borderRadius: 999,
  },
  scrubThumb: {
    position: 'absolute',
    top: -6,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    transform: [{ translateX: -9 }],
  },
  readingDock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dockTab: {
    flex: 1,
    minWidth: 44,
    minHeight: 48,
    paddingVertical: 6,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  dockTabLabel: {
    fontSize: 12,
    lineHeight: 16,
  },
  pressed: {
    opacity: 0.72,
  },
  inactive: {
    opacity: 0.35,
  },

  // Shared Frosted Drawers (Non-blurring backdrop)
  drawerBackdropWrap: {
    ...StyleSheet.absoluteFill,
    zIndex: 42,
    justifyContent: 'flex-end',
  },
  drawerBackdropSide: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  frostedDrawerSheet: {
    position: 'relative',
    overflow: 'hidden',
    paddingHorizontal: 16,
    gap: 14,
  },
  settingsDrawerOuter: {
    paddingHorizontal: 0,
    gap: 0,
  },
  settingsScrollFlex: {
    flexGrow: 0,
    flexShrink: 1,
    paddingHorizontal: 16,
    zIndex: 1,
  },
  frostedDrawerBottom: {
    width: '100%',
    height: '76%',
    borderTopWidth: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  frostedDrawerBottomAuto: {
    width: '100%',
    maxHeight: '82%',
    borderTopWidth: 1,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
  },
  frostedDrawerSide: {
    width: 392,
    maxWidth: '92%',
    height: '100%',
    borderLeftWidth: 1,
    borderTopLeftRadius: 24,
    borderBottomLeftRadius: 24,
  },
  frostedDrawerSideCompact: {
    width: 384,
    maxWidth: '92%',
    height: '100%',
    borderLeftWidth: 1,
    borderTopLeftRadius: 24,
    borderBottomLeftRadius: 24,
  },
  drawerHandle: {
    width: 36,
    height: 4,
    borderRadius: 999,
    alignSelf: 'center',
    opacity: 0.22,
    marginBottom: -2,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  drawerHeaderCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  drawerTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  drawerSub: {
    fontSize: 12,
  },
  drawerCloseCircle: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  drawerSection: {
    gap: 8,
  },
  sectionEyebrow: {
    fontSize: 12,
    fontWeight: '600',
  },

  // TOC Drawer specifics
  tocHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  tocHeaderLead: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tocCoverThumb: {
    width: 40,
    height: 50,
    borderRadius: 8,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tocTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  tocTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tocTitle: {
    fontSize: 15,
    fontWeight: '700',
    flexShrink: 1,
  },
  tocStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    flexShrink: 0,
  },
  tocStatusPillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  tocSubline: {
    fontSize: 12,
    lineHeight: 16,
  },
  tocControlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tocSearchBox: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 10,
  },
  tocSearchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    padding: 0,
  },
  tocClearText: {
    fontSize: 12,
    fontWeight: '600',
  },
  tocToolBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
  },
  tocToolBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  tocIconSquareBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  tocRangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  tocRangeFlex: {
    flex: 1,
    minWidth: 0,
  },
  tocRangeScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tocRangeChip: {
    minHeight: 38,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    justifyContent: 'center',
  },
  tocRangeChipText: {
    fontSize: 12,
    lineHeight: 16,
  },
  locateBtn: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  locateBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tocList: {
    flex: 1,
  },
  tocListContent: {
    paddingBottom: 16,
    gap: 8,
  },
  tocGridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tocGridCell: {
    width: '31.3%',
    minHeight: 44,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tocGridCellText: {
    fontSize: 12,
    textAlign: 'center',
  },
  tocRow: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
  },
  tocRowTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
  },
  loadMoreChaptersBtn: {
    width: '100%',
    minHeight: 44,
    marginTop: 6,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreChaptersText: {
    fontSize: 12.5,
    fontWeight: '700',
  },

  // Brightness & Eye-Care Drawer
  presetGrid3: {
    flexDirection: 'row',
    gap: 8,
  },
  atmosphereBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 8,
  },
  atmosphereBtnText: {
    fontSize: 12,
  },
  frostedWellCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
    gap: 12,
  },
  wellDivider: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
  sliderSection: {
    gap: 8,
  },
  sliderLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sliderLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  sliderVal: {
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  sliderInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  themeSwatchCard: {
    flex: 1,
    borderRadius: 16,
    padding: 9,
    alignItems: 'center',
    gap: 7,
  },
  themeSwatchPreview: {
    width: '100%',
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    padding: 8,
    justifyContent: 'space-between',
  },
  swatchBarLong: {
    width: '75%',
    height: 5,
    borderRadius: 999,
  },
  swatchBarShort: {
    width: '50%',
    height: 5,
    borderRadius: 999,
  },
  themeSwatchLabel: {
    fontSize: 12,
  },

  // Settings Drawer
  settingsScrollContent: {
    gap: 15,
  },
  modeGrid4: {
    flexDirection: 'row',
    gap: 6,
  },
  modeCard: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  modeCardLabel: {
    fontSize: 12,
    lineHeight: 16,
  },
  segTrack3: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  segBtn3: {
    flex: 1,
    minHeight: 40,
    borderRadius: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  segBtnText: {
    fontSize: 12,
  },
  widthSchematicBox: {
    height: 13,
    borderRadius: 2,
    borderWidth: 1.5,
    opacity: 0.78,
  },
  prefRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  prefCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  prefTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  prefSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  miniSegTrack: {
    flexDirection: 'row',
    borderRadius: 999,
    borderWidth: 1,
    padding: 2,
    flexShrink: 0,
  },
  miniSegBtn: {
    minHeight: 36,
    minWidth: 44,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniSegText: {
    fontSize: 12,
  },
  frostedSwitch: {
    width: 42,
    height: 24,
    borderRadius: 999,
    padding: 2,
    justifyContent: 'center',
    flexShrink: 0,
  },
  frostedSwitchKnob: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
  },
  frostedSwitchKnobOn: {
    alignSelf: 'flex-end',
  },
});
