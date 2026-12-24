import { mostRecentBookCall } from '../../src/state/dialogueResume';
import { useCoverTransition } from '../../src/components/useCoverTransition';
import { PersonalJacket } from '../../src/components/PersonalJacket';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { getAppRuntime } from '../../src/bootstrap';
import {
  buildDramaSearchCatalogUrl,
  buildVideoFallbackSearchCatalogUrl,
  filterDramaCategories,
  getCuratedVideoQuality,
  getVideoSourceAccess,
  hasPlayableVideoItems,
  isCuratedChineseAnimationSource,
  type VideoSourceProtocol,
} from '../../src/application/videoSourceAccess';
import {
  BOOK_COVER_PALETTE,
  BookIcon,
  CheckIcon,
  ChevronIcon,
  ClockIcon,
  CompassIcon,
  MicIcon,
  PaperCard,
  PlusIcon,
  PrimaryButton,
  RefreshIcon,
  ScreenShell,
  SearchIcon,
  SecondaryButton,
  SheetModal,
  SparkIcon,
  useReduceMotion,
  useResponsiveLayout,
} from '../../src/components';
import {
  ComicChapterPreviewList,
  ComicPosterCard,
  ComicPosterCover,
  SourceMarketSheet,
  StoreFilterSortBar,
  StoreHeroCarousel,
  StoreHistorySheet,
  StoreHorizontalShelf,
  StoreQuickLinksBar,
  StoreRankingBoard,
  StoreRecentHistoryStrip,
  type ComicBadgeMetaLike,
  type ComicPreviewChapterItem,
  type StoreFilterBarState,
  type StoreHeroItem,
  type StoreQuickLinkItem,
  type StoreRankingEntry as StoreRankingCardEntry,
  type StoreViewMode,
} from '../../src/components/store';
import {
  DEFAULT_VIDEO_FILTER_STATE,
  VideoBrowseModes,
  VideoCatalogTools,
  VideoLiveChannelCard,
  VideoSpotlight,
  type VideoBrowseMode,
  type VideoFilterState,
} from '../../src/components/store/VideoDiscovery';
import { SourcePreviewCard, type SourcePreviewContent } from '../../src/components/store/SourcePreviewCard';
import {
  ShortDramaPlayerSheet,
  VideoDetailSheet,
  VideoSuggestions,
  VideoListRow,
  VideoPosterCard,
  warmVideoChannelCatalog,
  warmVideoPlaybackTarget,
  type VideoSeriesPrefsPatch,
  type VideoWatchProgressPayload,
} from '../../src/components/video';
import {
  OnlineComicReader,
  type OnlineComicProgressPayload,
} from '../../src/components/reader/OnlineComicReader';
import { resolveComicImageUrlForWeb } from '../../src/components/reader/comicManifest';
import {
  extractRemoteEpubCover,
  getCachedRemoteEpubCover,
  isRemoteEpubCoverEligibleUrl,
} from '../../src/infrastructure/bookSource/remoteEpubCoverExtractor';
import {
  getComicQuickStartPresets,
  getCuratedPresetsByMediaKind,
  getSourceCatalogKey,
  getSourceDisplayName,
  isAdultCuratedSource,
  isUnavailableCuratedSource,
  resolveSourceMediaKind,
  type CuratedSourcePreset,
} from '../../src/content/curatedBookSources';
import { isMainlandComicProtocol } from '../../src/domain/comicSourceMetadata';
import {
  loadStoreSourceSelectionPrefs,
  saveStoreSourceSelectionPrefs,
} from '../../src/application/storeSourcePrefs';
import { resolveEffectiveSearchUrlTemplate } from '../../src/infrastructure/bookSource/builtinSearchTemplates';
import {
  DEFAULT_STORE_FILTER_STATE,
  buildStoreRankings,
  buildStoreShelves,
  extractComicBadgeMeta,
  filterAndSortStoreBooks,
  isComicBookFormat,
  isComicProtocol,
  mergeCrossSourceSearchResults,
  pickStoreHeroItems,
  resolveStoreChannelForSource,
  type CrossSourceSearchGroup,
  type MergedCrossSourceGroup,
} from '../../src/domain/storeCurator';
import {
  DIMENSION_META,
  type BookSourceCatalog,
  type BookSourceFormat,
  type ComicReadingHint,
  type Dimension,
  type KnowledgeItem,
} from '../../src/domain/types';
import {
  detectComicPreviewProtocol,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
  type ComicChapterPreviewResult,
  type ComicPreviewChapter,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import {
  isCompleteInlineNovelBookUrl,
  isMainlandNovelBookUrl,
  MAINLAND_NOVEL_IMPORT_CHAPTER_LIMIT,
  MAINLAND_NOVEL_PREVIEW_CHAPTER_LIMIT,
  supportsMainlandNovelContinuation,
} from '../../src/infrastructure/bookSource/mainlandNovelSources';
import {
  clearComicWatchHistory,
  getComicWatchRecord,
  loadComicWatchHistory,
  removeComicWatchRecord,
  saveComicWatchRecord,
  toggleComicFollow,
  type ComicWatchRecord,
} from '../../src/infrastructure/bookSource/comicWatchHistory';
import {
  fetchMacCmsCategories,
  isMacCmsCatalogUrl,
  type MacCmsCategory,
  type MacCmsVideo,
} from '../../src/infrastructure/video/macCmsClient';
import { fetchVideoSourceCatalog } from '../../src/infrastructure/video/m3uPlaylistClient';
import {
  loadVideoCatalogSnapshot,
  saveVideoCatalogSnapshot,
} from '../../src/infrastructure/video/videoCatalogCache';
import {
  clearVideoWatchHistory,
  loadVideoWatchHistory,
  removeVideoWatchRecord,
  saveVideoWatchRecord,
  updateVideoSeriesPrefs,
  type VideoWatchRecord,
} from '../../src/infrastructure/video/videoWatchHistory';
import {
  buildUnifiedStoreHistory,
  hideBookFromHistory,
  hideBooksFromHistory,
  loadBookHistoryHiddenMap,
  type StoreHistoryFilter,
  type StoreMediaHistoryItem,
} from '../../src/application/storeMediaHistory';
import {
  LIBRARY_TOPICS,
  getScenariosForBook,
  getScenariosForCategory,
  pickFirstContentCardForBook,
  rankBooksByInterests,
  useAppStore,
  type BookImportStatus,
  type BookSourceBookItem,
  type BookSourceCategory,
  type BookSourceDownloadStage,
  type BookStructureUpgradeHint,
  type DialogueScenarioTemplate,
  type EnhancedBookShelfItem,
} from '../../src/state/useAppStore';
import { colors, dawnPalette, radius, resolveTouchHitSlop, typography } from '../../src/theme/tokens';
import { useAppTheme } from '../../src/components/useAppTheme';

// 2A1 朝霞画廊（Dawn Gallery Pro）视觉常量（引用统一 dawnPalette）
const PAPER_CANVAS = dawnPalette.canvas;
const PAPER_SURFACE = Platform.OS === 'android' ? dawnPalette.surfaceAndroid : dawnPalette.surfaceTranslucent;
const PAPER_SURFACE_SOLID = dawnPalette.surface;
const INK_GREEN = dawnPalette.pine;
const INK_GREEN_DARK = dawnPalette.pineDark;
const INK_GREEN_SOFT = dawnPalette.pineSoftTint;
const INK_GREEN_SOFT_SOLID = dawnPalette.pineSoft;
const WARM_ORANGE = dawnPalette.warm;
const WARM_ORANGE_SOFT = dawnPalette.warmSoft;
const CARD_BORDER = dawnPalette.hairline;
const DAWN_INK = dawnPalette.ink;
const DAWN_MUTED = dawnPalette.muted;
const DAWN_SUBTLE = dawnPalette.subtle;
const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;

const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};

const DAWN_STORE_CSS_ID = 'lumitalk-dawn-store-2a1-css';
function ensureWebDawnStoreCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head) return;
  if (!doc.getElementById('lumitalk-dawn-serif-css')) {
    const serifEl = doc.createElement('style');
    serifEl.id = 'lumitalk-dawn-serif-css';
    serifEl.textContent = `
[data-dawn-serif="1"] {
  font-family: "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif !important;
}
`;
    doc.head.appendChild(serifEl);
  }
  if (doc.getElementById(DAWN_STORE_CSS_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = DAWN_STORE_CSS_ID;
  styleEl.textContent = `
@keyframes dawn2a1DotBreath {
  0%, 100% { transform: scale(1); opacity: 0.92; }
  50% { transform: scale(1.38); opacity: 0.45; }
}
@keyframes dawn2a1CardRise {
  from { opacity: 0; transform: translateY(14px) scale(0.95); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
[data-dawn-dot-breath="1"] {
  animation: dawn2a1DotBreath 2.6s ease-in-out infinite;
}
[data-dawn-stagger="1"] {
  animation: dawn2a1CardRise 0.42s cubic-bezier(0.22, 1.12, 0.36, 1) both;
}
[data-dawn-book-card="1"] [data-dawn-book-3d="angled"] {
  transform: perspective(380px) rotateY(-10deg) rotateX(1.2deg);
  transition: transform 0.42s cubic-bezier(0.22, 1.12, 0.36, 1), box-shadow 0.42s cubic-bezier(0.22, 1, 0.36, 1);
}
[data-dawn-book-card="1"]:hover [data-dawn-book-3d="angled"] {
  transform: perspective(380px) rotateY(-4deg) rotateX(0deg) translateY(-4px) scale(1.025);
}
[data-dawn-book-card="1"] [data-dawn-book-3d="flat"] {
  transition: transform 0.42s cubic-bezier(0.22, 1.12, 0.36, 1), box-shadow 0.42s cubic-bezier(0.22, 1, 0.36, 1);
}
[data-dawn-book-card="1"]:hover [data-dawn-book-3d="flat"] {
  transform: translateY(-4px) scale(1.03);
}
[data-dawn-book-card="1"]:hover [data-dawn-book-shadow="1"] {
  transform: scaleX(0.86);
  opacity: 0.65;
}
@media (prefers-reduced-motion: reduce) {
  [data-dawn-dot-breath="1"],
  [data-dawn-stagger="1"] {
    animation: none !important;
  }
}
`;
  doc.head.appendChild(styleEl);
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(25, 94, 71, ${alpha})`;
}

function darkenHex(hex: string, factor: number): string {
  const clean = hex.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#12382B';
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function renderHighlightedText(
  text: string,
  query: string,
  highlightStyle: TextStyle
): React.ReactNode {
  const q = query.trim();
  if (!q) return text;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return text;
  return (
    <>
      {text.slice(0, idx)}
      <Text style={highlightStyle}>{text.slice(idx, idx + q.length)}</Text>
      {text.slice(idx + q.length)}
    </>
  );
}

interface Dawn3DBookCoverProps {
  width: number;
  height: number;
  coverUri?: string | null;
  coverColor: string;
  coverAccent?: string;
  title: string;
  code?: string;
  angled?: boolean;
  showRibbon?: boolean;
  showFloorShadow?: boolean;
  shelved?: boolean;
}

const Dawn3DBookCover = React.memo(function Dawn3DBookCover({
  width,
  height,
  coverUri,
  coverColor,
  coverAccent = '#F3D9A6',
  title,
  code,
  angled = false,
  showRibbon = true,
  showFloorShadow = false,
  shelved = false,
}: Dawn3DBookCoverProps): React.JSX.Element {
  const rawCoverUri = coverUri?.trim() ?? '';
  const [proxiedCoverUri, setProxiedCoverUri] = useState<string | null>(null);
  const proxyFallback = proxiedCoverUri === rawCoverUri;
  const normalizedUri =
    Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(rawCoverUri, { forceProxy: proxyFallback })
      : rawCoverUri;
  const { imageLoaded, imageFailed, imageOpacity, onLoad, onError } = useCoverTransition(normalizedUri);
  const handleImageError = () => {
    if (
      Platform.OS === 'web' &&
      !proxyFallback &&
      /^https:\/\//i.test(rawCoverUri)
    ) {
      const proxied = resolveComicImageUrlForWeb(rawCoverUri, { forceProxy: true });
      if (proxied && proxied !== normalizedUri) {
        setProxiedCoverUri(rawCoverUri);
        return;
      }
    }
    onError();
  };
  const cleanImprint = useMemo(() => {
    const trimmed = code?.trim() ?? '';
    if (!trimmed) return '晴语文库';
    if (/^opds-[a-z0-9]{6,}$/i.test(trimmed)) return '在线书库';
    if (/^[a-f0-9]{12,}$/i.test(trimmed)) return '电子书';
    if (/^(?:miaoshuge|zaobook|luoba|shuhai|yuanqi|bqquge|jiuxiao|kaixinguo|xingchake|litmemo|deqixs|17k|penana|czbooks|lustinpages|cbeta|haodoo|github|ws)-/i.test(trimmed)) {
      return '在线书库';
    }
    return trimmed;
  }, [code]);
  const showRealImage = normalizedUri.length > 0 && !imageFailed;
  const midColor = darkenHex(coverColor, 0.68);
  const darkColor = darkenHex(coverColor, 0.42);
  const webBoxShadow = angled
    ? '-5px 9px 15px rgba(18,28,24,0.16), inset 3px 0 5px rgba(0,0,0,0.24)'
    : '0 6px 14px rgba(18,28,24,0.12), inset 3px 0 5px rgba(0,0,0,0.22)';

  const web3dAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { dawnBook3d: angled ? 'angled' : 'flat' } } as Record<string, unknown>)
      : {};
  const webShadowAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { dawnBookShadow: '1' } } as Record<string, unknown>)
      : {};

  return (
    <View style={[styles.dawnBookOuter, { width: width + 4 }]}>
      <View
        {...web3dAttr}
        style={[
          styles.dawnBookBody,
          {
            width,
            height,
            backgroundColor: coverColor,
          },
          Platform.OS === 'web'
            ? ({
                backgroundImage: `linear-gradient(150deg, ${coverColor} 0%, ${midColor} 60%, ${darkColor} 100%)`,
                boxShadow: webBoxShadow,
              } as unknown as ViewStyle)
            : styles.dawnBookNativeShadow,
        ]}
      >
        {/* 右侧拟真纸页叠边 */}
        <View
          pointerEvents="none"
          style={[
            styles.dawnBookPageEdge,
            Platform.OS === 'web'
              ? ({
                  backgroundImage:
                    'repeating-linear-gradient(180deg, #F8F2E8 0px, #F8F2E8 1px, #DFD4C3 1px, #DFD4C3 2px)',
                  boxShadow: '1.5px 1.5px 3px rgba(0,0,0,0.13)',
                } as unknown as ViewStyle)
              : null,
          ]}
        />

        {/* 精装封面主裁切层（仅无真图时渲染烫金排版兜底，杜绝真书封面文字叠印） */}
        <View style={styles.dawnBookInnerClip}>
          {!showRealImage || !imageLoaded ? (
            <PersonalJacket title={title} color={coverColor} accent={coverAccent}
              imprint={cleanImprint}
            />
          ) : null}

          {showRealImage ? (
            <Animated.Image
              key={normalizedUri}
              source={{ uri: normalizedUri }}
              resizeMode="cover"
              fadeDuration={0}
              onLoad={onLoad}
              onError={handleImageError}
              style={[
                StyleSheet.absoluteFill,
                { width: '100%', height: '100%', opacity: imageOpacity },
              ]}
            />
          ) : null}

          {/* 左侧书脊压痕与折线高光 */}
          <View pointerEvents="none" style={styles.dawnBookSpineOverlay}>
            <View style={styles.dawnBookSpineDark} />
            <View style={styles.dawnBookSpineLight} />
          </View>

          {/* 封面斜向柔和漫反射 */}
          {Platform.OS === 'web' ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundImage:
                    'linear-gradient(125deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.03) 40%, rgba(0,0,0,0.14) 100%)',
                } as unknown as ViewStyle,
              ]}
            />
          ) : null}
        </View>

        {/* 燕尾烫金书签丝带 */}
        {showRibbon ? (
          <View
            pointerEvents="none"
            style={[
              styles.dawnBookRibbon,
              Platform.OS === 'web'
                ? ({
                    backgroundImage: 'linear-gradient(180deg, #F0C77E 0%, #B87B28 100%)',
                    clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%)',
                  } as unknown as ViewStyle)
                : null,
            ]}
          />
        ) : null}

        {/* 右上角极简入架圆勾标（严格对齐 2A1：不贴暖橙「记」角标保持书封纯净） */}
        {shelved ? (
          <View style={styles.dawnShelvedCircleBadge} accessibilityLabel="已在书架">
            <CheckIcon size={9} color="#FFFFFF" strokeWidth={2.8} />
          </View>
        ) : null}
      </View>

      {/* 书底柔和落地投影 */}
      {showFloorShadow ? (
        <View
          {...webShadowAttr}
          pointerEvents="none"
          style={[
            styles.dawnBookFloorShadow,
            { width: Math.round(width * 0.72) },
            Platform.OS === 'web'
              ? ({
                  backgroundImage:
                    'radial-gradient(ellipse at center, rgba(24,36,30,0.16) 0%, rgba(24,36,30,0) 74%)',
                  transition: 'transform 0.42s cubic-bezier(0.22, 1.12, 0.36, 1), opacity 0.42s ease',
                } as unknown as ViewStyle)
              : null,
          ]}
        />
      ) : null}
    </View>
  );
});

const FEATURED_TAB_ID = '__featured__';
const STORE_RENDER_BATCH_SIZE = 24;

const FEATURED_CLASSIC_KEYWORDS = [
  '非暴力沟通',
  '掌控谈话',
  '关键对话',
  '金字塔原理',
  '被讨厌的勇气',
  '思考，快与慢',
  '思考快与慢',
  '亲密关系',
  '影响力',
  '沟通的艺术',
  '高效能人士的七个习惯',
  '认知觉醒',
  '爱的五种语言',
  '人性的弱点',
  '自卑与超越',
  '原则',
] as const;

const SEARCH_QUICK_TAGS = [
  '非暴力沟通',
  '掌控谈话',
  '亲密关系',
  '金字塔原理',
  '被讨厌的勇气',
  '沟通',
] as const;

const COMIC_SEARCH_QUICK_TAGS = [
  '奇幻',
  '恋爱',
  '冒险',
  '日常',
  '校园',
  'Pepper',
] as const;

const VIDEO_ONBOARDING_PRESET_IDS = [
  '360zy-vod',
  'diyizy-vod',
  'iptv-cn-public',
] as const;

const VIDEO_SEARCH_QUICK_TAGS = [
  '电影',
  '科幻',
  '纪录片',
  '动漫',
  '悬疑',
  '央视',
] as const;

const DRAMA_ONBOARDING_PRESET_IDS = [
  'guangsu-manju',
  '360zy-drama',
  'uku-drama',
  'ffzy-drama',
] as const;

const DRAMA_SEARCH_QUICK_TAGS = [
  '漫剧',
  '爽文',
  '都市',
  '甜宠',
  '逆袭',
  '古装',
] as const;

type StoreTabChannel = 'book' | 'comic' | 'video' | 'drama';

interface VideoCatalogCacheEntry {
  items: MacCmsVideo[];
  categories: MacCmsCategory[];
  page: number;
  nextPage: number | null;
  loadedAt: number;
  unavailableSections?: string[];
}

interface VideoSearchGroup {
  sourceId: string;
  sourceName: string;
  items: MacCmsVideo[];
}

const COMIC_SLATE = '#182328';
const COMIC_SLATE_SOFT = '#EDF2F3';

function toComicBadgeMetaLike(
  book: BookSourceBookItem,
  catalog?: BookSourceCatalog | null
): ComicBadgeMetaLike {
  const meta = extractComicBadgeMeta(book, catalog);
  return {
    isComic: meta.isComic,
    modeLabel: meta.modeLabel,
    languageLabel: meta.languageLabel,
    statusLabel: meta.statusLabel,
    readingHint: meta.readingHint ?? undefined,
  };
}

const DOWNLOAD_STAGES: readonly {
  key: Exclude<BookSourceDownloadStage, 'idle' | 'error'>;
  label: string;
}[] = [
  { key: 'catalog', label: '目录' },
  { key: 'downloading', label: '下载' },
  { key: 'verifying', label: '校验' },
  { key: 'ready', label: '可阅读' },
];

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap' } as unknown as TextStyle)
    : undefined;

function chunkIntoRows<T>(items: readonly T[], cols: number): T[][] {
  const safeCols = Math.max(1, cols);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += safeCols) {
    rows.push(items.slice(i, i + safeCols));
  }
  return rows;
}

function formatFileSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return '未知大小';
  }
  if (sizeBytes < 1024) {
    return `${Math.round(sizeBytes)} B`;
  }
  if (sizeBytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(1)} MB`;
}

function resolveDimensionCoverColor(
  dimension: Dimension,
  preferredHex?: string | null,
  seedKey?: string | null
): string {
  const trimmed = preferredHex?.trim() ?? '';
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed;
  }
  const seed = seedKey?.trim() ?? '';
  if (seed && /^(?:cbeta-|github-|haodoo-|ws-|miaoshuge-|zaobook-|luoba-|shuhai-|yuanqi-|bqquge-|jiuxiao-|kaixinguo-|xingchake-|litmemo-|deqixs-|17k-)/i.test(seed)) {
    let hash = 2166136261;
    for (let i = 0; i < seed.length; i += 1) {
      hash ^= seed.charCodeAt(i);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return BOOK_COVER_PALETTE[hash % BOOK_COVER_PALETTE.length]!.coverColor;
  }
  const matchedTopic = LIBRARY_TOPICS.find((t) => t.key === dimension);
  return matchedTopic?.coverColor ?? BOOK_COVER_PALETTE[0]!.coverColor;
}

function resolveCoverAccentForColor(colorHex: string): string {
  const matched = BOOK_COVER_PALETTE.find(
    (opt) => opt.coverColor.toLowerCase() === colorHex.toLowerCase()
  );
  return matched?.coverAccent ?? '#FCE8D5';
}

function getStageIndex(stage: BookSourceDownloadStage): number {
  switch (stage) {
    case 'catalog':
      return 0;
    case 'downloading':
      return 1;
    case 'verifying':
      return 2;
    case 'ready':
      return 3;
    default:
      return -1;
  }
}

const GENERIC_PLACEHOLDER_PREFIX_RE =
  /^(?:暂无|待补充|无|略|通用练习|自由对话|围绕本节|请结合本章|暂无具体口诀|本书核心内容|本节核心要点)/;

function isSafeDataImageUri(uri: string | null | undefined): uri is string {
  const trimmed = uri?.trim() ?? '';
  return /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(trimmed);
}

function cleanSingleLineText(raw: string | null | undefined): string {
  return (raw ?? '').replace(/\s+/g, ' ').trim();
}

function extractOneLinePracticeCue(
  card: KnowledgeItem | null | undefined,
  fallbackScenario: DialogueScenarioTemplate | null
): string {
  if (card) {
    const cleanTitle = cleanSingleLineText(card.title).toLowerCase();
    const candidates = [
      { value: cleanSingleLineText(card.mantra), minLen: 6 },
      { value: cleanSingleLineText(card.coreMechanism), minLen: 10 },
      { value: cleanSingleLineText(card.summary), minLen: 12 },
    ];
    for (const candidate of candidates) {
      if (
        candidate.value.length >= candidate.minLen &&
        !GENERIC_PLACEHOLDER_PREFIX_RE.test(candidate.value) &&
        candidate.value.toLowerCase() !== cleanTitle
      ) {
        return candidate.value;
      }
    }
  }
  if (fallbackScenario?.practiceGoal?.trim()) {
    return fallbackScenario.practiceGoal.trim();
  }
  return '结合本章核心思路，带入一个真实生活场景直接开口练。';
}

function InlineDownloadStageBar({
  stage,
  ratio,
  loadedBytes,
  totalBytes,
  format,
  unit,
}: {
  stage: BookSourceDownloadStage;
  ratio?: number | null;
  loadedBytes?: number;
  totalBytes?: number | null;
  format?: BookSourceFormat;
  unit?: 'bytes' | 'chapters';
}): React.JSX.Element {
  const { isDark, palette } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const checkScale = useRef(new Animated.Value(1)).current;
  const activeIdx = getStageIndex(stage);
  const isError = stage === 'error';
  const isReady = stage === 'ready';

  useEffect(() => {
    if (!isReady || reduceMotion) {
      checkScale.setValue(1);
      return;
    }
    checkScale.setValue(0.55);
    const anim = Animated.spring(checkScale, {
      toValue: 1,
      friction: 5,
      tension: 210,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [isReady, reduceMotion, checkScale]);

  const percentValue = isReady
    ? 100
    : stage === 'verifying'
      ? 90
      : stage === 'downloading'
        ? ratio !== null && ratio !== undefined
          ? Math.max(18, Math.min(86, Math.round(ratio * 100)))
          : 58
        : stage === 'catalog'
          ? 24
          : 0;

  const errorBg = isDark ? 'rgba(220, 76, 62, 0.16)' : colors.status.dangerSoft;
  const errorBorder = isDark ? 'rgba(255, 118, 102, 0.34)' : '#EBC2B7';
  const errorText = isDark ? '#FF9A8B' : colors.status.danger;

  return (
    <View
      style={[
        styles.stageCard,
        {
          backgroundColor: isError ? errorBg : isReady ? palette.pineSoft : palette.surfaceTranslucent,
          borderColor: isError ? errorBorder : isReady ? palette.pineBorder : palette.hairline,
        },
      ]}
      accessibilityRole="progressbar"
    >
      <View style={styles.stageHeaderRow}>
        {isReady ? (
          <Animated.View
            style={[
              styles.stageReadyBadge,
              { backgroundColor: palette.pine, transform: [{ scale: checkScale }] },
            ]}
          >
            <CheckIcon size={10} color={isDark ? '#081611' : '#FFFFFF'} strokeWidth={2.8} />
          </Animated.View>
        ) : null}
        <Text
          style={[
            styles.stageHeaderTitle,
            { color: isError ? errorText : palette.pine },
          ]}
          numberOfLines={1}
        >
          {isError
            ? '处理未完成，请重试或换一本书'
            : isReady
              ? '已解析入架，可随时阅读与对话'
              : stage === 'verifying'
                ? '正在 SHA256 校验分章…'
                : stage === 'downloading'
                  ? unit === 'chapters'
                    ? '正在抓取免费章节…'
                    : format
                      ? `正在下载 ${format.toUpperCase()} 原书…`
                      : '正在下载原书…'
                  : '正在拉取原书目录…'}
        </Text>
        <Text style={[styles.stageBytesText, { color: isError ? errorText : palette.pine }]}>
          {isError
            ? '重试'
            : totalBytes && stage === 'downloading'
              ? unit === 'chapters'
                ? `${loadedBytes ?? 0} / ${totalBytes} 章`
                : `${formatFileSize(loadedBytes ?? 0)} / ${formatFileSize(totalBytes)}`
              : `${percentValue}%`}
        </Text>
      </View>

      {!isError ? (
        <View style={[styles.stageTrack, { backgroundColor: palette.hairline }]}>
          <View style={[styles.stageFill, { width: `${percentValue}%`, backgroundColor: palette.pine }]} />
        </View>
      ) : null}

      <View style={styles.stagePillsGrid}>
        {DOWNLOAD_STAGES.map((step, idx) => {
          const done = !isError && (isReady || activeIdx >= idx);
          const current = !isError && !isReady && activeIdx === idx;
          return (
            <View
              key={step.key}
              style={[
                styles.stageStepPill,
                done && { backgroundColor: palette.pineSoft },
                current && { backgroundColor: palette.warmSoft },
              ]}
            >
              <Text
                style={[
                  styles.stageStepPillText,
                  { color: done ? palette.pine : current ? palette.warm : palette.subtle },
                  (done || current) && { fontWeight: '600' },
                ]}
                numberOfLines={1}
              >
                {step.label}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

export default function BookstoreScreen(): React.JSX.Element {
  const router = useRouter();
  const routeParams = useLocalSearchParams<{
    channel?: string | string[];
    sourceId?: string | string[];
  }>();
  const rawRouteChannel = Array.isArray(routeParams.channel)
    ? routeParams.channel[0]
    : routeParams.channel;
  const rawRouteSourceId = Array.isArray(routeParams.sourceId)
    ? routeParams.sourceId[0]
    : routeParams.sourceId;
  const reduceMotion = useReduceMotion();
  const { isWide, isMedium, isCompact, width, horizontalPadding } = useResponsiveLayout();
  const isCompactTopBar = width > 0 && width < 560;
  const isNarrowTopBar = width > 0 && width < 440;
  const { isDark: isObsidianTheme, palette: activePalette } = useAppTheme();
  const gridColumns =
    width >= 1240 ? 6 : width >= 1020 ? 5 : width >= 630 ? 4 : width < 349 ? 2 : 3;
  const gridContentWidth = Math.max(
    260,
    Math.min(width, 1200) - horizontalPadding * 2
  );
  const coverWidth = Math.min(
    isWide ? 148 : isMedium ? 132 : 115,
    Math.max(
      74,
      Math.floor(((gridContentWidth - (gridColumns - 1) * 14) / gridColumns) * 0.86)
    )
  );
  const comicGridWidth = Math.min(
    isWide ? 168 : isMedium ? 148 : 128,
    Math.max(
      84,
      Math.floor(((gridContentWidth - (gridColumns - 1) * 14) / gridColumns) * 0.94)
    )
  );
  const mainScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const shelvesYRef = useRef<number>(0);
  const rankingsYRef = useRef<number>(0);
  const libraryYRef = useRef<number>(0);

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const datasetEpoch = useAppStore((s) => s.datasetEpoch);

  const savedBookSources = useAppStore((s) => s.bookSources);
  const bookSources = useMemo(() => savedBookSources.map((source) => {
    const name = getSourceDisplayName(source);
    return name === source.name ? source : { ...source, name };
  }), [savedBookSources]);
  const activeBookSourceId = useAppStore((s) => s.activeBookSourceId);
  const bookSourceCatalogs = useAppStore((s) => s.bookSourceCatalogs);
  const bookSourceCoversBySourceId = useAppStore(
    (s) => s.bookSourceCoversBySourceId
  );
  const privateBookCoverDataUris = useAppStore(
    (s) => s.privateBookCoverDataUris
  );
  const bookDownloadProgress = useAppStore((s) => s.bookDownloadProgress);
  const bookSourceDownloadStage = useAppStore(
    (s) => s.bookSourceDownloadStage
  );

  const userInterests = useAppStore((s) => s.userInterests);
  const bookShelf = useAppStore((s) => s.bookShelf);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const voiceBookId = useAppStore((s) => s.voiceBookId);
  const voiceChapterTitle = useAppStore((s) => s.voiceChapterTitle);
  const activeVoiceSessionId = useAppStore((s) => s.activeVoiceSessionId);
  const voiceSessions = useAppStore((s) => s.voiceSessions);
  const readingProgressByBook = useAppStore((s) => s.readingProgressByBook);

  const loadBookSources = useAppStore((s) => s.loadBookSources);
  const selectBookSource = useAppStore((s) => s.selectBookSource);
  const saveBookSource = useAppStore((s) => s.saveBookSource);
  const deleteBookSource = useAppStore((s) => s.deleteBookSource);
  const loadBookSourceCatalog = useAppStore((s) => s.loadBookSourceCatalog);
  const loadMoreBookSourceCatalog = useAppStore(
    (s) => s.loadMoreBookSourceCatalog
  );
  const searchBookSourceRemote = useAppStore((s) => s.searchBookSourceRemote);
  const getCoverUriForCatalogBook = useAppStore(
    (s) => s.getCoverUriForCatalogBook
  );
  const resolvePrivateBookCover = useAppStore((s) => s.resolvePrivateBookCover);
  const findBookImportStatusForCatalogBook = useAppStore(
    (s) => s.findBookImportStatusForCatalogBook
  );
  const findImportedCatalogBookIds = useAppStore(
    (s) => s.findImportedCatalogBookIds
  );
  const getBookStructureUpgradeHint = useAppStore(
    (s) => s.getBookStructureUpgradeHint
  );
  const upgradeImportedBookStructure = useAppStore(
    (s) => s.upgradeImportedBookStructure
  );
  const ensureCatalogBookReadyForDialogue = useAppStore(
    (s) => s.ensureCatalogBookReadyForDialogue
  );
  const selectDialogueBookTarget = useAppStore(
    (s) => s.selectDialogueBookTarget
  );
  const importBookFromBookSource = useAppStore(
    (s) => s.importBookFromBookSource
  );
  const resetBookSourceDownloadStage = useAppStore(
    (s) => s.resetBookSourceDownloadStage
  );
  const showToast = useAppStore((s) => s.showToast);

  // Store 2.0 四频道（图书｜漫画｜影视｜短剧）& 筛选 & 视图态（同步恢复上次选择的频道与各频道源记忆）
  const initialSourcePrefsRef = useRef(loadStoreSourceSelectionPrefs());
  const routeChannelValid =
    rawRouteChannel === 'book' ||
    rawRouteChannel === 'comic' ||
    rawRouteChannel === 'video' ||
    rawRouteChannel === 'drama';
  const [activeChannel, setActiveChannel] = useState<StoreTabChannel>(() =>
    routeChannelValid
      ? (rawRouteChannel as StoreTabChannel)
      : initialSourcePrefsRef.current.activeChannel
  );
  const manualChannelPickedRef = useRef<boolean>(
    routeChannelValid || initialSourcePrefsRef.current.hasSavedChannel
  );
  const lastSourceIdByChannelRef = useRef<Record<StoreTabChannel, string | null>>({
    book:
      rawRouteChannel === 'book' && rawRouteSourceId?.trim()
        ? rawRouteSourceId.trim()
        : initialSourcePrefsRef.current.sourceIdByChannel.book,
    comic:
      rawRouteChannel === 'comic' && rawRouteSourceId?.trim()
        ? rawRouteSourceId.trim()
        : initialSourcePrefsRef.current.sourceIdByChannel.comic,
    video:
      rawRouteChannel === 'video' && rawRouteSourceId?.trim()
        ? rawRouteSourceId.trim()
        : initialSourcePrefsRef.current.sourceIdByChannel.video,
    drama:
      rawRouteChannel === 'drama' && rawRouteSourceId?.trim()
        ? rawRouteSourceId.trim()
        : initialSourcePrefsRef.current.sourceIdByChannel.drama,
  });
  const [selectedBookChannelSourceId, setSelectedBookChannelSourceId] = useState<
    string | null
  >(() =>
    rawRouteChannel === 'book' && rawRouteSourceId?.trim()
      ? rawRouteSourceId.trim()
      : initialSourcePrefsRef.current.sourceIdByChannel.book
  );
  const [selectedComicChannelSourceId, setSelectedComicChannelSourceId] = useState<
    string | null
  >(() =>
    rawRouteChannel === 'comic' && rawRouteSourceId?.trim()
      ? rawRouteSourceId.trim()
      : initialSourcePrefsRef.current.sourceIdByChannel.comic
  );
  const [sourceMarketMode, setSourceMarketMode] = useState<'discover' | 'switch' | null>(null);
  const [sourceMarketVideoFilter, setSourceMarketVideoFilter] = useState<'video_cn_vod' | 'video_live_tv'>();
  const [addingPresetId, setAddingPresetId] = useState<string | null>(null);
  const [filterState, setFilterState] = useState<StoreFilterBarState>(
    DEFAULT_STORE_FILTER_STATE
  );
  const [libraryViewMode, setLibraryViewMode] = useState<StoreViewMode>('grid');

  // 影视与短剧频道状态（共享 MacCMS 流媒体引擎，来源与记住的选中项各自独立）
  const [selectedVideoSourceId, setSelectedVideoSourceId] = useState<string | null>(
    rawRouteChannel === 'video' && rawRouteSourceId?.trim()
      ? rawRouteSourceId.trim()
      : initialSourcePrefsRef.current.sourceIdByChannel.video
  );
  const [selectedDramaSourceId, setSelectedDramaSourceId] = useState<string | null>(
    rawRouteChannel === 'drama' && rawRouteSourceId?.trim()
      ? rawRouteSourceId.trim()
      : initialSourcePrefsRef.current.sourceIdByChannel.drama
  );
  const [videoCategory, setVideoCategory] = useState<{ sourceId: string; id: string } | null>(null);
  const [videoCatalogCache, setVideoCatalogCache] = useState<
    Record<string, VideoCatalogCacheEntry>
  >({});
  const [videoLoading, setVideoLoading] = useState<boolean>(false);
  const [videoLoadingMore, setVideoLoadingMore] = useState<boolean>(false);
  const videoPageRequest = useRef<AbortController | null>(null);
  const videoResumeRequest = useRef<AbortController | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoRefreshSeq, setVideoRefreshSeq] = useState<number>(0);
  const videoRefreshTarget = useRef<string | null>(null);
  const [videoFilterState, setVideoFilterState] = useState<VideoFilterState>(
    DEFAULT_VIDEO_FILTER_STATE
  );
  const [videoWatchHistory, setVideoWatchHistory] = useState<VideoWatchRecord[]>(
    () => loadVideoWatchHistory()
  );
  const [comicWatchHistory, setComicWatchHistory] = useState<ComicWatchRecord[]>(
    () => loadComicWatchHistory()
  );
  const [bookHistoryHiddenMap, setBookHistoryHiddenMap] = useState<
    Record<string, number>
  >(() => loadBookHistoryHiddenMap());
  const [historySheetVisible, setHistorySheetVisible] = useState(false);
  const [historySheetInitialFilter, setHistorySheetInitialFilter] =
    useState<StoreHistoryFilter>('all');
  const [resumingHistoryItemId, setResumingHistoryItemId] = useState<string | null>(
    null
  );
  const [onlineComicSession, setOnlineComicSession] = useState<{
    book: BookSourceBookItem;
    sourceId: string;
    initialChapterIndex: number;
    initialChapterId?: string;
    initialChapterPreview?: ComicChapterPreviewResult;
    initialPageIndex: number;
  } | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<MacCmsVideo | null>(null);
  const [selectedVideoSourceIdModal, setSelectedVideoSourceIdModal] = useState<
    string | null
  >(null);
  const [videoCurrentRemoteMap, setVideoCurrentRemoteMap] = useState<
    Record<string, MacCmsVideo[]>
  >({});
  const [videoCurrentRemoteMeta, setVideoCurrentRemoteMeta] = useState<{
    channel: StoreTabChannel;
    sourceId: string;
    query: string;
    failed: boolean;
  } | null>(null);
  const [videoCrossRemoteMap, setVideoCrossRemoteMap] = useState<
    Record<string, MacCmsVideo[]>
  >({});
  const [videoCrossRemoteMeta, setVideoCrossRemoteMeta] = useState<{
    channel: StoreTabChannel;
    query: string;
    searchedCount: number;
    failedCount: number;
  } | null>(null);
  const lastHandledRouteParamKeyRef = useRef<string>('');

  const hasMountedFocusRef = useRef(false);
  const [belowFoldReady, setBelowFoldReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let frameId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (!cancelled) setBelowFoldReady(true);
    };
    if (typeof requestAnimationFrame === 'function') {
      frameId = requestAnimationFrame(finish);
    } else {
      timerId = setTimeout(finish, 0);
    }
    return () => {
      cancelled = true;
      if (frameId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(frameId);
      }
      if (timerId !== null) clearTimeout(timerId);
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!hasMountedFocusRef.current) {
        hasMountedFocusRef.current = true;
        return;
      }
      let cancelled = false;
      let frameId: number | null = null;
      let timerId: ReturnType<typeof setTimeout> | null = null;
      const syncHistory = () => {
        if (cancelled) return;
        const nextVideo = loadVideoWatchHistory();
        const nextVideoKey = JSON.stringify(nextVideo);
        setVideoWatchHistory((prev) =>
          JSON.stringify(prev) === nextVideoKey ? prev : nextVideo
        );
        const nextComic = loadComicWatchHistory();
        const nextComicKey = JSON.stringify(nextComic);
        setComicWatchHistory((prev) =>
          JSON.stringify(prev) === nextComicKey ? prev : nextComic
        );
        const nextHidden = loadBookHistoryHiddenMap();
        const nextHiddenKey = JSON.stringify(nextHidden);
        setBookHistoryHiddenMap((prev) =>
          JSON.stringify(prev) === nextHiddenKey ? prev : nextHidden
        );
      };
      if (typeof requestAnimationFrame === 'function') {
        frameId = requestAnimationFrame(syncHistory);
      } else {
        timerId = setTimeout(syncHistory, 0);
      }
      return () => {
        cancelled = true;
        if (frameId !== null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(frameId);
        }
        if (timerId !== null) clearTimeout(timerId);
      };
    }, [])
  );

  // 页面视图状态
  const [activeTabId, setActiveTabId] = useState<string>(FEATURED_TAB_ID);
  const [categoryPanelExpanded, setCategoryPanelExpanded] = useState<boolean>(false);
  const [renderedLibraryCount, setRenderedLibraryCount] = useState<number>(
    STORE_RENDER_BATCH_SIZE
  );
  const lastLocalRevealAtRef = useRef<number>(0);
  const lastAutoPageTriggerAtRef = useRef<number>(0);
  const [scenarioBatchIndex, setScenarioBatchIndex] = useState<number>(0);
  const [startingScenarioId, setStartingScenarioId] = useState<string | null>(
    null
  );
  const [resumingLastChat, setResumingLastChat] = useState<boolean>(false);

  // 搜索 Sheet（支持当前源 / 全源聚合）
  const [bookBrowseAllSources, setBookBrowseAllSources] = useState<boolean>(
    () => initialSourcePrefsRef.current.bookBrowseAllSources
  );
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchScope, setSearchScope] = useState<'current' | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [remoteSearching, setRemoteSearching] = useState<boolean>(false);
  const remoteSearchSeqRef = useRef<number>(0);
  const remoteSearchAbortRef = useRef<AbortController | null>(null);
  const [remoteSearchBooks, setRemoteSearchBooks] = useState<
    BookSourceBookItem[] | null
  >(null);
  const [remoteSearchMeta, setRemoteSearchMeta] = useState<{
    channel: StoreTabChannel;
    sourceId: string;
    query: string;
    failed: boolean;
  } | null>(null);
  const [crossSourceRemoteMap, setCrossSourceRemoteMap] = useState<
    Record<string, BookSourceBookItem[]>
  >({});
  const [crossSourceRemoteMeta, setCrossSourceRemoteMeta] = useState<{
    channel: StoreTabChannel;
    query: string;
    remoteSearchedCount: number;
    localOnlyCount: number;
    failedCount: number;
  } | null>(null);

  const cancelInFlightRemoteSearch = useCallback(() => {
    remoteSearchSeqRef.current += 1;
    remoteSearchAbortRef.current?.abort();
    remoteSearchAbortRef.current = null;
    setRemoteSearching(false);
  }, []);

  const clearRemoteSearchResults = useCallback(() => {
    cancelInFlightRemoteSearch();
    setRemoteSearchBooks(null);
    setRemoteSearchMeta(null);
    setCrossSourceRemoteMap({});
    setCrossSourceRemoteMeta(null);
    setVideoCurrentRemoteMap({});
    setVideoCurrentRemoteMeta(null);
    setVideoCrossRemoteMap({});
    setVideoCrossRemoteMeta(null);
  }, [cancelInFlightRemoteSearch]);

  // 切换频道时清理搜索状态，避免图书/漫画/影视/短剧搜索词与远程缓存串台
  useEffect(() => {
    setSearchQuery('');
    clearRemoteSearchResults();
  }, [activeChannel, clearRemoteSearchResults]);

  // 关闭搜索抽屉时立即中止在途远程检索请求
  useEffect(() => {
    if (!searchOpen) {
      cancelInFlightRemoteSearch();
    }
  }, [searchOpen, cancelInFlightRemoteSearch]);

  // 选书/漫画详情 Sheet
  const [selectedBook, setSelectedBook] = useState<BookSourceBookItem | null>(
    null
  );
  const [selectedBookSourceId, setSelectedBookSourceId] = useState<
    string | null
  >(null);
  const [comicPreviewResult, setComicPreview] = useState<{
    key: string;
    result: ComicChapterPreviewResult;
  } | null>(null);
  const [comicPreviewLoading, setComicPreviewLoading] =
    useState<boolean>(false);
  const [comicPreviewError, setComicPreviewError] = useState<string | null>(
    null
  );
  const [comicPreviewRetryKey, setComicPreviewRetryKey] = useState<number>(0);
  const comicPreviewRetryTarget = useRef<string | null>(null);
  const [comicPreviewLoadingMore, setComicPreviewLoadingMore] = useState(false);
  const [comicPreviewLoadMoreError, setComicPreviewLoadMoreError] = useState<string | null>(null);
  const comicPreviewRequest = useRef<{
    key: string;
    controller: AbortController;
    firstPage: Promise<ComicChapterPreviewResult> | null;
  } | null>(null);
  const comicPreviewPagePending = useRef(false);
  const [detailDescExpanded, setDetailDescExpanded] = useState<boolean>(false);
  const [detailTechExpanded, setDetailTechExpanded] = useState<boolean>(false);
  const [addingToShelf, setAddingToShelf] = useState<boolean>(false);
  const [startingDialogue, setStartingDialogue] = useState<boolean>(false);
  const [usingPersonalNote, setUsingPersonalNote] = useState<boolean>(false);
  const [upgradingStructure, setUpgradingStructure] = useState<boolean>(false);
  const [upgradeFeedback, setUpgradeFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [retryingPrivateCover, setRetryingPrivateCover] =
    useState<boolean>(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailReadyBookId, setDetailReadyBookId] = useState<string | null>(
    null
  );
  const shelfAddedCheckScale = useRef(new Animated.Value(1)).current;
  const surfaceDepthAnim = useRef(new Animated.Value(0)).current;
  const channelTabNodeRefs = useRef<Partial<Record<StoreTabChannel, unknown>>>({});
  const [channelTabWidths, setChannelTabWidths] = useState<
    Partial<Record<StoreTabChannel, number>>
  >({});
  const [webChannelThumbRect, setWebChannelThumbRect] = useState<{
    x: number;
    width: number;
  } | null>(null);
  const [channelThumbAnimate, setChannelThumbAnimate] = useState(false);
  const channelThumbX = useRef(new Animated.Value(0)).current;
  const channelThumbWidth = useRef(new Animated.Value(0)).current;
  const channelThumbInitializedRef = useRef(false);

  const measureWebChannelThumb = useCallback((channel: StoreTabChannel) => {
    if (Platform.OS !== 'web') return;
    const node = channelTabNodeRefs.current[channel] as
      | { offsetLeft?: number; offsetWidth?: number }
      | null
      | undefined;
    if (
      !node ||
      typeof node.offsetLeft !== 'number' ||
      typeof node.offsetWidth !== 'number' ||
      node.offsetWidth <= 0
    ) {
      return;
    }
    const nextX = node.offsetLeft;
    const nextW = node.offsetWidth;
    setWebChannelThumbRect((prev) =>
      prev &&
      Math.abs(prev.x - nextX) < 0.5 &&
      Math.abs(prev.width - nextW) < 0.5
        ? prev
        : { x: nextX, width: nextW }
    );
  }, []);

  const handleChannelTabLayout = useCallback(
    (channel: StoreTabChannel, event: LayoutChangeEvent) => {
      const { width } = event.nativeEvent.layout;
      if (width <= 0) return;
      if (Platform.OS === 'web') {
        measureWebChannelThumb(activeChannel);
      }
      setChannelTabWidths((prev) => {
        const existing = prev[channel];
        if (existing !== undefined && Math.abs(existing - width) < 0.5) {
          return prev;
        }
        return { ...prev, [channel]: width };
      });
    },
    [activeChannel, measureWebChannelThumb]
  );

  // Web 端在频道、紧凑态或任一按钮宽度变化时直接读取 DOM offsetLeft/offsetWidth（相对 padding-box 零误差）
  useEffect(() => {
    if (Platform.OS !== 'web') return undefined;
    measureWebChannelThumb(activeChannel);
    const raf = requestAnimationFrame(() => measureWebChannelThumb(activeChannel));
    return () => cancelAnimationFrame(raf);
  }, [activeChannel, isCompact, isCompactTopBar, isNarrowTopBar, channelTabWidths, measureWebChannelThumb]);

  const activeChannelTabRect = useMemo(() => {
    if (Platform.OS === 'web') {
      return webChannelThumbRect;
    }
    const order: readonly StoreTabChannel[] = ['book', 'comic', 'video', 'drama'];
    const targetIdx = order.indexOf(activeChannel);
    if (targetIdx < 0) return null;
    const targetW = channelTabWidths[activeChannel];
    if (!targetW || targetW <= 0) return null;
    let x = 3; // channelSegmentTrack padding
    for (let i = 0; i < targetIdx; i += 1) {
      const w = channelTabWidths[order[i]!];
      if (!w || w <= 0) return null;
      x += w + 2; // channelSegmentTrack gap
    }
    return { x, width: targetW };
  }, [activeChannel, channelTabWidths, webChannelThumbRect]);

  const hasChannelThumbRect = Boolean(
    activeChannelTabRect && activeChannelTabRect.width > 0
  );

  useEffect(() => {
    if (!activeChannelTabRect || activeChannelTabRect.width <= 0) return undefined;
    if (!channelThumbInitializedRef.current) {
      channelThumbInitializedRef.current = true;
      channelThumbX.setValue(activeChannelTabRect.x);
      channelThumbWidth.setValue(activeChannelTabRect.width);
      if (Platform.OS === 'web') {
        const raf = requestAnimationFrame(() => setChannelThumbAnimate(true));
        return () => cancelAnimationFrame(raf);
      }
      return undefined;
    }
    if (Platform.OS === 'web') return undefined;
    if (reduceMotion) {
      channelThumbX.setValue(activeChannelTabRect.x);
      channelThumbWidth.setValue(activeChannelTabRect.width);
      return undefined;
    }
    const anim = Animated.parallel([
      Animated.spring(channelThumbX, {
        toValue: activeChannelTabRect.x,
        tension: 220,
        friction: 24,
        useNativeDriver: false,
      }),
      Animated.spring(channelThumbWidth, {
        toValue: activeChannelTabRect.width,
        tension: 220,
        friction: 24,
        useNativeDriver: false,
      }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [activeChannelTabRect, reduceMotion, channelThumbX, channelThumbWidth]);

  const isAnySheetOpen =
    searchOpen ||
    selectedBook !== null ||
    selectedVideo !== null ||
    onlineComicSession !== null ||
    sourceMarketMode !== null;

  useEffect(() => {
    ensureWebDawnStoreCss();
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      surfaceDepthAnim.setValue(isAnySheetOpen ? 1 : 0);
      return;
    }
    const anim = Animated.timing(surfaceDepthAnim, {
      toValue: isAnySheetOpen ? 1 : 0,
      duration: 380,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    });
    anim.start();
    return () => anim.stop();
  }, [isAnySheetOpen, reduceMotion, surfaceDepthAnim]);

  const autoLoadedKeysRef = useRef<Set<string>>(new Set());
  const privateBookCoverDataUrisRef = useRef(privateBookCoverDataUris);
  privateBookCoverDataUrisRef.current = privateBookCoverDataUris;
  const privateCoverInFlightRef = useRef<Set<string>>(new Set());
  const privateCoverAttemptedRef = useRef<Set<string>>(new Set());
  const privateCoverSignatureRef = useRef<string>('');
  const privateCoverBatchSeqRef = useRef<number>(0);
  const privateCoverViewKeyRef = useRef<string>('');
  const [remoteEpubCoverUris, setRemoteEpubCoverUris] = useState<Record<string, string>>({});
  const remoteEpubCoverUrisRef = useRef(remoteEpubCoverUris);
  remoteEpubCoverUrisRef.current = remoteEpubCoverUris;
  const remoteEpubCoverAttemptedRef = useRef<Set<string>>(new Set());
  // 入架成功时的勾标回弹微动效（严格遵循系统减少动态效果偏好）
  useEffect(() => {
    if (!detailReadyBookId || reduceMotion) {
      shelfAddedCheckScale.setValue(1);
      return;
    }
    shelfAddedCheckScale.setValue(0.55);
    const anim = Animated.spring(shelfAddedCheckScale, {
      toValue: 1,
      friction: 5,
      tension: 210,
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
  }, [detailReadyBookId, reduceMotion, shelfAddedCheckScale]);

  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  const enabledBookSources = useMemo(
    () =>
      bookSources.filter(
        (src) => src.enabled && src.mediaKind !== 'video' && src.mediaKind !== 'drama' &&
          !isUnavailableCuratedSource(src)
      ),
    [bookSources]
  );

  const bookChannelSources = useMemo(
    () =>
      enabledBookSources.filter(
        (src) =>
          resolveStoreChannelForSource(
            src,
            bookSourceCatalogs[src.id]?.catalog
          ) === 'book'
      ),
    [enabledBookSources, bookSourceCatalogs]
  );

  const comicChannelSources = useMemo(
    () =>
      enabledBookSources.filter(
        (src) =>
          resolveStoreChannelForSource(
            src,
            bookSourceCatalogs[src.id]?.catalog
          ) === 'comic'
      ),
    [enabledBookSources, bookSourceCatalogs]
  );

  const videoChannelSources = useMemo(
    () =>
      bookSources.flatMap((src) => {
        if (!src.enabled || resolveSourceMediaKind(src) !== 'video') return [];
        const access = getVideoSourceAccess(src);
        return access.canBrowse
          ? [
              {
                ...src,
                adult: access.adult,
                videoQuality: getCuratedVideoQuality(src),
                videoProtocol: access.protocol as VideoSourceProtocol | null,
              },
            ]
          : [];
      }),
    [bookSources]
  );

  const dramaChannelSources = useMemo(
    () =>
      bookSources.flatMap((src) => {
        if (!src.enabled || resolveSourceMediaKind(src) !== 'drama') return [];
        const access = getVideoSourceAccess(src);
        return access.canBrowse
          ? [
              {
                ...src,
                adult: access.adult,
                videoQuality: getCuratedVideoQuality(src),
                videoProtocol: access.protocol as VideoSourceProtocol | null,
              },
            ]
          : [];
      }),
    [bookSources]
  );

  const allStreamChannelSources = useMemo(
    () => [...videoChannelSources, ...dramaChannelSources],
    [videoChannelSources, dramaChannelSources]
  );

  // 响应 URL 参数 ?channel=book|comic|video|drama & ?sourceId=...
  useEffect(() => {
    const ch = rawRouteChannel?.trim().toLowerCase() ?? '';
    const sid = rawRouteSourceId?.trim() ?? '';
    const paramKey = `${ch}::${sid}`;
    if (!ch && !sid) return;
    if (lastHandledRouteParamKeyRef.current === paramKey) return;
    lastHandledRouteParamKeyRef.current = paramKey;

    if (ch === 'book' || ch === 'comic' || ch === 'video' || ch === 'drama') {
      manualChannelPickedRef.current = true;
      setActiveChannel(ch);
      if (sid) {
        lastSourceIdByChannelRef.current[ch] = sid;
        if (ch === 'video') {
          setVideoCategory(null);
          setSelectedVideoSourceId(sid);
        } else if (ch === 'drama') {
          setVideoCategory(null);
          setSelectedDramaSourceId(sid);
        } else if (ch === 'comic') {
          setSelectedComicChannelSourceId(sid);
          selectBookSource(sid);
        } else {
          setSelectedBookChannelSourceId(sid);
          setBookBrowseAllSources(false);
          selectBookSource(sid);
        }
        saveStoreSourceSelectionPrefs({
          activeChannel: ch,
          sourceIdByChannel: { [ch]: sid },
          ...(ch === 'book' ? { bookBrowseAllSources: false } : {}),
        });
      } else {
        saveStoreSourceSelectionPrefs({ activeChannel: ch });
      }
    } else if (sid) {
      const matchedDrama = dramaChannelSources.find((v) => v.id === sid);
      const matchedVideo = videoChannelSources.find((v) => v.id === sid);
      if (matchedDrama) {
        manualChannelPickedRef.current = true;
        setActiveChannel('drama');
        setVideoCategory(null);
        setSelectedDramaSourceId(sid);
        lastSourceIdByChannelRef.current.drama = sid;
        saveStoreSourceSelectionPrefs({
          activeChannel: 'drama',
          sourceIdByChannel: { drama: sid },
        });
      } else if (matchedVideo) {
        manualChannelPickedRef.current = true;
        setActiveChannel('video');
        setVideoCategory(null);
        setSelectedVideoSourceId(sid);
        lastSourceIdByChannelRef.current.video = sid;
        const mode: VideoBrowseMode =
          matchedVideo.videoProtocol === 'm3u_iptv' ? 'live' : 'vod';
        saveStoreSourceSelectionPrefs({
          activeChannel: 'video',
          sourceIdByChannel: { video: sid },
          videoSourceIdByMode: { [mode]: sid },
        });
      } else {
        const matchedBook = enabledBookSources.find((b) => b.id === sid);
        if (matchedBook) {
          const targetCh = resolveStoreChannelForSource(
            matchedBook,
            bookSourceCatalogs[matchedBook.id]?.catalog
          );
          manualChannelPickedRef.current = true;
          setActiveChannel(targetCh);
          lastSourceIdByChannelRef.current[targetCh] = sid;
          if (targetCh === 'comic') {
            setSelectedComicChannelSourceId(sid);
          } else if (targetCh === 'book') {
            setSelectedBookChannelSourceId(sid);
            setBookBrowseAllSources(false);
          }
          selectBookSource(sid);
          saveStoreSourceSelectionPrefs({
            activeChannel: targetCh,
            sourceIdByChannel: { [targetCh]: sid },
            ...(targetCh === 'book' ? { bookBrowseAllSources: false } : {}),
          });
        }
      }
    }
  }, [
    rawRouteChannel,
    rawRouteSourceId,
    videoChannelSources,
    dramaChannelSources,
    enabledBookSources,
    bookSourceCatalogs,
    selectBookSource,
  ]);

  // 若用户尚未手动切频道，跟随外部/持久化已选中的书源归属频道
  useEffect(() => {
    if (manualChannelPickedRef.current || !activeBookSourceId) return;
    const matched = enabledBookSources.find((s) => s.id === activeBookSourceId);
    if (!matched) return;
    const inferred = resolveStoreChannelForSource(
      matched,
      bookSourceCatalogs[matched.id]?.catalog
    );
    if (inferred !== activeChannel) {
      setActiveChannel(inferred);
    }
  }, [activeBookSourceId, enabledBookSources, bookSourceCatalogs, activeChannel]);

  const isComicChannel = activeChannel === 'comic';
  const isVideoChannel = activeChannel === 'video';
  const isDramaChannel = activeChannel === 'drama';
  const isStreamVideoChannel = isVideoChannel || isDramaChannel;
  const activeStreamChannelSources = isDramaChannel ? dramaChannelSources : videoChannelSources;
  const activeChannelSources = isComicChannel
    ? comicChannelSources
    : bookChannelSources;

  const resolvedActiveVideoSource = useMemo(() => {
    const selectedId = isDramaChannel ? selectedDramaSourceId : selectedVideoSourceId;
    if (selectedId) {
      const matched = activeStreamChannelSources.find(
        (s) => s.id === selectedId
      );
      if (matched) return matched;
    }
    const remembered = lastSourceIdByChannelRef.current[isDramaChannel ? 'drama' : 'video'];
    if (remembered) {
      const matched = activeStreamChannelSources.find((s) => s.id === remembered);
      if (matched) return matched;
    }
    return activeStreamChannelSources[0] ?? null;
  }, [activeStreamChannelSources, isDramaChannel, selectedDramaSourceId, selectedVideoSourceId]);

  const videoBrowseMode: VideoBrowseMode =
    !isDramaChannel && resolvedActiveVideoSource?.videoProtocol === 'm3u_iptv' ? 'live' : 'vod';
  const lastVideoSourceIdByMode = useRef<Partial<Record<VideoBrowseMode, string>>>({
    ...initialSourcePrefsRef.current.videoSourceIdByMode,
  });

  useEffect(() => {
    if (resolvedActiveVideoSource) {
      if (isDramaChannel) {
        lastSourceIdByChannelRef.current.drama = resolvedActiveVideoSource.id;
      } else {
        lastSourceIdByChannelRef.current.video = resolvedActiveVideoSource.id;
        lastVideoSourceIdByMode.current[videoBrowseMode] = resolvedActiveVideoSource.id;
      }
    }
  }, [resolvedActiveVideoSource, isDramaChannel, videoBrowseMode]);

  const activeVideoSourceId = resolvedActiveVideoSource?.id ?? null;
  // Category IDs are local to a provider. Switch the source and its chosen category in one render.
  const videoCategoryId = videoCategory?.sourceId === activeVideoSourceId ? videoCategory.id : null;
  const switcherCategories = useMemo(() => {
    const bySource = new Map<string, readonly MacCmsCategory[]>();
    if (isStreamVideoChannel && sourceMarketMode === 'switch') {
      for (const source of activeStreamChannelSources) {
        const categories = videoCatalogCache[`${source.id}::`]?.categories;
        if (categories?.length) {
          bySource.set(
            source.id,
            isDramaChannel && !source.adult ? filterDramaCategories(categories, source.catalogUrl) : categories
          );
        }
      }
    }
    return bySource;
  }, [isStreamVideoChannel, isDramaChannel, sourceMarketMode, videoCatalogCache, activeStreamChannelSources]);
  const activeVideoCacheKey = activeVideoSourceId
    ? `${activeVideoSourceId}::${videoCategoryId ?? ''}`
    : '';
  const activeVideoData = activeVideoCacheKey
    ? (videoCatalogCache[activeVideoCacheKey] ?? null)
    : null;
  const activeVideoCatalogUrl = resolvedActiveVideoSource?.catalogUrl ?? null;
  const activeVideoIsAdult = resolvedActiveVideoSource?.adult;
  const activeVideoIsChineseAnimation = Boolean(
    resolvedActiveVideoSource && isCuratedChineseAnimationSource(resolvedActiveVideoSource)
  );
  const activeVideoHasCatalog = activeVideoData !== null;
  const unavailableLiveSections = videoBrowseMode === 'live' ? activeVideoData?.unavailableSections : undefined;

  const handleRetryVideoCatalog = () => {
    videoPageRequest.current?.abort();
    videoRefreshTarget.current = activeVideoCacheKey;
    setVideoRefreshSeq((previous) => previous + 1);
  };

  // 切换影视源时重置本地筛选，保留在切换弹窗里指定的分区
  useEffect(() => {
    setVideoFilterState(DEFAULT_VIDEO_FILTER_STATE);
    setVideoError(null);
  }, [activeVideoSourceId]);

  // 切换影视分类时重置本地筛选条件（确保父分类聚合返回的新片单不被旧年份/状态筛选误隐藏）
  useEffect(() => {
    setVideoFilterState(DEFAULT_VIDEO_FILTER_STATE);
  }, [videoCategoryId]);

  useEffect(() => {
    return () => {
      videoPageRequest.current?.abort();
    };
  }, [isStreamVideoChannel, activeVideoCacheKey]);

  useEffect(() => {
    return () => {
      videoResumeRequest.current?.abort();
    };
  }, [isStreamVideoChannel, activeVideoCacheKey, selectedVideo]);

  // 进入影视或短剧频道且当前源/分类尚无缓存时拉取第 1 页片单：
  // 1. 优先 0ms 命中本地 SWR 持久化快照先渲染片单，超过 2 分钟在后台静默刷新；
  // 2. MacCMS 源跳过串行 `ac=list` 阻塞，拿到 `ac=detail` 立刻展示影片，需要分类栏时并行补齐分类。
  useEffect(() => {
    if (!isStreamVideoChannel || !activeVideoCatalogUrl || !activeVideoCacheKey) {
      return;
    }
    const refreshRequested = videoRefreshTarget.current === activeVideoCacheKey;
    videoRefreshTarget.current = null;
    if (activeVideoHasCatalog && !refreshRequested) {
      setVideoLoading(false);
      setVideoError(null);
      return;
    }

    let silentRevalidate = false;
    if (!activeVideoHasCatalog && !refreshRequested) {
      const snapshot = loadVideoCatalogSnapshot(activeVideoCacheKey);
      if (snapshot && snapshot.items.length > 0) {
        setVideoCatalogCache((prev) => {
          if (prev[activeVideoCacheKey]) return prev;
          return {
            ...prev,
            [activeVideoCacheKey]: {
              items: snapshot.items,
              categories: snapshot.categories,
              page: snapshot.page,
              nextPage: snapshot.nextPage,
              loadedAt: snapshot.loadedAt,
              unavailableSections: snapshot.unavailableSections,
            },
          };
        });
        setVideoLoading(false);
        setVideoError(null);
        // 2 分钟内的新鲜快照直接复用，超过 2 分钟后台静默刷新最新剧集
        if (Date.now() - snapshot.loadedAt < 2 * 60 * 1000) {
          return;
        }
        silentRevalidate = true;
      }
    }

    const controller = new AbortController();
    if (!silentRevalidate) {
      setVideoLoading(true);
      setVideoError(null);
    }
    const shouldParallelFetchCategories =
      !activeVideoIsChineseAnimation &&
      !videoCategoryId &&
      isMacCmsCatalogUrl(activeVideoCatalogUrl);

    void fetchVideoSourceCatalog({
      catalogUrl: activeVideoCatalogUrl,
      page: 1,
      categoryId: videoCategoryId ?? undefined,
      adultSource: activeVideoIsAdult,
      skipCategoryHydrate: true,
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        const loadedAt = Date.now();
        setVideoCatalogCache((prev) => {
          const next = { ...prev };
          if (refreshRequested && videoBrowseMode === 'live') {
            // A recovered live group can change the order of every cached slice.
            const sourcePrefix = `${activeVideoSourceId}::`;
            for (const key of Object.keys(next)) {
              if (key !== activeVideoCacheKey && key.startsWith(sourcePrefix)) delete next[key];
            }
          }
          const existingCats = prev[activeVideoCacheKey]?.categories ?? [];
          const resolvedCats =
            res.categories && res.categories.length > 0 ? res.categories : existingCats;
          const entry = {
            items: res.items,
            categories: resolvedCats,
            page: res.page,
            nextPage: res.nextPage,
            loadedAt,
            unavailableSections: res.unavailableSections,
          };
          next[activeVideoCacheKey] = entry;
          saveVideoCatalogSnapshot({ cacheKey: activeVideoCacheKey, ...entry });
          return next;
        });
        setVideoLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (!silentRevalidate) {
          setVideoError(
            err instanceof Error && err.message.trim()
              ? err.message
              : isDramaChannel
                ? '暂时无法连接该短剧源，请重试或切换其他剧源。'
                : '暂时无法连接该影视源，请重试或切换其他片源。'
          );
          setVideoLoading(false);
        }
      });

    if (shouldParallelFetchCategories) {
      void fetchMacCmsCategories({
        catalogUrl: activeVideoCatalogUrl,
        signal: controller.signal,
      })
        .then((cats) => {
          if (controller.signal.aborted || !cats || cats.length === 0) return;
          const normalizedCats = activeVideoIsAdult
            ? cats.map((cat) => ({ ...cat, adult: true }))
            : cats;
          setVideoCatalogCache((prev) => {
            const current = prev[activeVideoCacheKey];
            if (!current) return prev;
            const updated = { ...current, categories: normalizedCats };
            saveVideoCatalogSnapshot({ cacheKey: activeVideoCacheKey, ...updated });
            return { ...prev, [activeVideoCacheKey]: updated };
          });
        })
        .catch(() => {
          // 分类元数据补拉失败不影响主片单浏览
        });
    }

    return () => {
      controller.abort();
    };
  }, [
    isStreamVideoChannel,
    isDramaChannel,
    activeVideoCatalogUrl,
    activeVideoIsAdult,
    activeVideoIsChineseAnimation,
    activeVideoHasCatalog,
    activeVideoCacheKey,
    activeVideoSourceId,
    videoBrowseMode,
    videoCategoryId,
    videoRefreshSeq,
  ]);

  const resolvedActiveSource = useMemo(() => {
    const channelSelectedId = isComicChannel
      ? selectedComicChannelSourceId
      : selectedBookChannelSourceId;
    if (channelSelectedId) {
      const selected = activeChannelSources.find(
        (src) => src.id === channelSelectedId
      );
      if (selected) return selected;
    }
    const rememberedId = lastSourceIdByChannelRef.current[activeChannel];
    if (rememberedId) {
      const remembered = activeChannelSources.find(
        (src) => src.id === rememberedId
      );
      if (remembered) return remembered;
    }
    if (activeBookSourceId) {
      const matched = activeChannelSources.find(
        (src) => src.id === activeBookSourceId
      );
      if (matched) return matched;
    }
    return activeChannelSources[0] ?? null;
  }, [
    activeChannelSources,
    activeBookSourceId,
    activeChannel,
    isComicChannel,
    selectedBookChannelSourceId,
    selectedComicChannelSourceId,
  ]);

  useEffect(() => {
    if (resolvedActiveSource) {
      lastSourceIdByChannelRef.current[activeChannel] = resolvedActiveSource.id;
    }
  }, [resolvedActiveSource, activeChannel]);

  const activeSourceId = resolvedActiveSource?.id ?? null;
  const bookSourceCatalogStatusById = useAppStore((state) => state.bookSourceCatalogStatusById);
  const activeCatalogStatus = activeSourceId ? bookSourceCatalogStatusById[activeSourceId] : undefined;
  const isBookAllSourcesActive =
    !isComicChannel &&
    !isStreamVideoChannel &&
    bookBrowseAllSources &&
    activeChannelSources.length > 1;

  const aggregatedBookView = useMemo(() => {
    const originMap = new Map<string, { sourceId: string; sourceName: string }>();
    if (!isBookAllSourcesActive) {
      return {
        catalog: null as BookSourceCatalog | null,
        originMap,
        loadedSourceCount: 0,
        loadingAny: false,
        loadingMoreAny: false,
        nextPageSourceIds: [] as string[],
      };
    }

    const perSourceBuckets: Array<{
      src: (typeof activeChannelSources)[number];
      sourceName: string;
      catId: string;
      books: BookSourceBookItem[];
      nextPageUrl?: string;
    }> = [];
    let loadedSourceCount = 0;
    let loadingAny = false;
    let loadingMoreAny = false;
    const nextPageSourceIds: string[] = [];

    for (const src of activeChannelSources) {
      const status = bookSourceCatalogStatusById[src.id];
      if (status?.loading) loadingAny = true;
      if (status?.loadingMore) loadingMoreAny = true;
      const cat = bookSourceCatalogs[src.id]?.catalog;
      if (!cat || cat.books.length === 0) continue;
      loadedSourceCount += 1;
      const sourceName = getSourceDisplayName(src);
      const catId = `agg-src:${src.id}`;
      const nextUrl = cat.nextPageUrl ?? cat.categories.find((c) => c.nextPageUrl)?.nextPageUrl;
      if (nextUrl) nextPageSourceIds.push(src.id);
      perSourceBuckets.push({
        src,
        sourceName,
        catId,
        books: cat.books,
        ...(nextUrl ? { nextPageUrl: nextUrl } : {}),
      });
    }

    if (perSourceBuckets.length === 0) {
      return {
        catalog: null as BookSourceCatalog | null,
        originMap,
        loadedSourceCount,
        loadingAny,
        loadingMoreAny,
        nextPageSourceIds,
      };
    }

    // 轮询交错合并各书源书目，避免单一超大书库淹没其余书源（保持原始 book.id 以便入架与详情匹配）
    const mergedBooks: BookSourceBookItem[] = [];
    const seenBookIds = new Set<string>();
    const maxLen = Math.max(...perSourceBuckets.map((b) => b.books.length));
    for (let idx = 0; idx < maxLen; idx += 1) {
      for (const bucket of perSourceBuckets) {
        const raw = bucket.books[idx];
        if (!raw || seenBookIds.has(raw.id)) continue;
        seenBookIds.add(raw.id);
        originMap.set(raw.id, { sourceId: bucket.src.id, sourceName: bucket.sourceName });
        mergedBooks.push({
          ...raw,
          categoryId: bucket.catId,
        });
      }
    }

    const categories: BookSourceCategory[] = perSourceBuckets.map((bucket) => ({
      id: bucket.catId,
      label: bucket.sourceName,
      dimension: bucket.books[0]?.dimension ?? 'charm',
      ...(bucket.nextPageUrl ? { nextPageUrl: bucket.nextPageUrl } : {}),
    }));

    const aggregatedCatalog: BookSourceCatalog = {
      schemaVersion: 1,
      sourceName: `全部书源（${loadedSourceCount}/${activeChannelSources.length}）`,
      updatedAt: new Date().toISOString(),
      basePath: '',
      categories,
      books: mergedBooks,
      ...(nextPageSourceIds.length > 0 ? { nextPageUrl: `agg://more/${nextPageSourceIds[0]}` } : {}),
    };

    return {
      catalog: aggregatedCatalog,
      originMap,
      loadedSourceCount,
      loadingAny,
      loadingMoreAny,
      nextPageSourceIds,
    };
  }, [isBookAllSourcesActive, activeChannelSources, bookSourceCatalogs, bookSourceCatalogStatusById]);

  const bookSourceLoading = isBookAllSourcesActive
    ? aggregatedBookView.loadedSourceCount === 0 && aggregatedBookView.loadingAny
    : (activeCatalogStatus?.loading ?? false);
  const bookSourceLoadingMore = isBookAllSourcesActive
    ? aggregatedBookView.loadingMoreAny
    : (activeCatalogStatus?.loadingMore ?? false);
  const activeCatalogEntry = activeSourceId
    ? (bookSourceCatalogs[activeSourceId] ?? null)
    : null;
  const activeCatalog = isBookAllSourcesActive
    ? (aggregatedBookView.catalog ?? activeCatalogEntry?.catalog ?? null)
    : (activeCatalogEntry?.catalog ?? null);
  const bookOriginSourceMap = aggregatedBookView.originMap;

  // 全站聚合模式下后台分批静默加载其余已启用书源目录
  useEffect(() => {
    if (!initialized || !isBookAllSourcesActive) return;
    let cancelled = false;
    const unloaded = activeChannelSources.filter((src) => {
      if (bookSourceCatalogs[src.id]?.catalog) return false;
      const status = bookSourceCatalogStatusById[src.id];
      if (status?.loading) return false;
      const loadKey = `${datasetEpoch}:${src.id}`;
      return !autoLoadedKeysRef.current.has(loadKey);
    });
    if (unloaded.length === 0) return;

    void (async () => {
      for (let i = 0; i < unloaded.length; i += 3) {
        if (cancelled) return;
        const batch = unloaded.slice(i, i + 3);
        await Promise.allSettled(
          batch.map((src) => {
            const loadKey = `${datasetEpoch}:${src.id}`;
            autoLoadedKeysRef.current.add(loadKey);
            return loadBookSourceCatalog(src.id);
          })
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    initialized,
    isBookAllSourcesActive,
    datasetEpoch,
    activeChannelSources,
    bookSourceCatalogs,
    bookSourceCatalogStatusById,
    loadBookSourceCatalog,
  ]);
  const showComicDirectory = isComicChannel && (isMainlandComicProtocol(activeCatalog?.protocol) ||
    activeCatalog?.protocol === 'manhuaku_html' ||
    activeCatalog?.protocol === 'mangadex_v5');

  // 进入书城若书源尚未加载目录则自动静默加载
  useEffect(() => {
    if (!initialized) return;
    if (!activeSourceId) {
      const emptyKey = `sources:${datasetEpoch}`;
      if (bookSources.length === 0 && !autoLoadedKeysRef.current.has(emptyKey)) {
        autoLoadedKeysRef.current.add(emptyKey);
        void loadBookSources();
      }
      return;
    }
    if (activeCatalog || bookSourceLoading) return;
    const loadKey = `${datasetEpoch}:${activeSourceId}`;
    if (autoLoadedKeysRef.current.has(loadKey)) return;
    autoLoadedKeysRef.current.add(loadKey);
    void loadBookSourceCatalog(activeSourceId);
  }, [
    initialized,
    datasetEpoch,
    activeSourceId,
    activeCatalog,
    bookSourceLoading,
    bookSources.length,
    loadBookSources,
    loadBookSourceCatalog,
  ]);

  // 切换分类或书源时重置场景轮换与展开面板
  useEffect(() => {
    setScenarioBatchIndex(0);
  }, [activeTabId, activeSourceId]);

  useEffect(() => {
    setCategoryPanelExpanded(false);
  }, [activeSourceId, activeChannel]);

  const categories = useMemo<BookSourceCategory[]>(() => {
    return activeCatalog?.categories.map((category) =>
      category.id === 'comic-manhua-zh' && category.label === '原创国漫（条漫）'
        ? { ...category, label: '华语漫画' }
        : category
    ) ?? [];
  }, [activeCatalog]);

  const categoryLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) {
      map.set(cat.id, cat.label);
    }
    return map;
  }, [categories]);

  const activeCategory = useMemo<BookSourceCategory | null>(() => {
    if (activeTabId === FEATURED_TAB_ID) return null;
    return categories.find((c) => c.id === activeTabId) ?? null;
  }, [activeTabId, categories]);
  const activeCategoryId = activeCategory?.id ?? FEATURED_TAB_ID;

  const categoryBookCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const book of activeCatalog?.books ?? []) {
      counts.set(book.categoryId, (counts.get(book.categoryId) ?? 0) + 1);
    }
    return counts;
  }, [activeCatalog?.books]);

  const hasPerCategoryPagination = useMemo(
    () => categories.some((cat) => Boolean(cat.nextPageUrl)),
    [categories]
  );
  const activeRemoteNextPageUrl = activeCategory
    ? (activeCategory.nextPageUrl ?? (hasPerCategoryPagination ? undefined : activeCatalog?.nextPageUrl))
    : activeCatalog?.nextPageUrl;
  const activeRemoteCategoryId = activeCategory?.nextPageUrl ? activeCategory.id : undefined;

  const isPrivateAuthSource = Boolean(
    resolvedActiveSource && resolvedActiveSource.authType !== 'none'
  );

  const privateCoverSourceSignature = `${activeSourceId ?? ''}|${resolvedActiveSource?.catalogUrl ?? ''}|${resolvedActiveSource?.authType ?? ''}|${resolvedActiveSource?.credentialRevision ?? ''}|${datasetEpoch}`;
  const privateCoverViewKey = `${activeSourceId ?? ''}|${activeCategoryId}|${searchOpen}`;

  // 切换书源、修改目录地址/鉴权方式/凭据或重置数据时清空私源封面请求去重记录
  useEffect(() => {
    if (privateCoverSignatureRef.current !== privateCoverSourceSignature) {
      privateCoverSignatureRef.current = privateCoverSourceSignature;
      privateCoverInFlightRef.current.clear();
      privateCoverAttemptedRef.current.clear();
    }
  }, [privateCoverSourceSignature]);

  // 已入架书籍真实封面索引：已下载并抽出内嵌封面的书，在书城列表中直接复用本地真封面
  const importedBookCoverMap = useMemo<Map<string, string>>(() => {
    const map = new Map<string, string>();
    for (const shelfBook of bookShelf) {
      const uri = shelfBook.coverUri?.trim();
      if (!uri) continue;
      map.set(shelfBook.id, uri);
      if (shelfBook.id.startsWith('booksource:')) {
        const lastColon = shelfBook.id.lastIndexOf(':');
        if (lastColon > 10) {
          const catalogBookId = shelfBook.id.slice(lastColon + 1);
          if (catalogBookId && !map.has(catalogBookId)) {
            map.set(catalogBookId, uri);
          }
        }
      }
    }
    return map;
  }, [bookShelf]);

  // 安全获取目录书的真实封面 URI（支持跨源指定 sourceIdOverride）：
  // - 私有鉴权源：严禁直传需鉴权 HTTP 地址导致 401 裂图，仅返回 Store 鉴权缓存的 data:image/... URI；
  // - 公共书源：优先官方封面 URL，其次复用已入架真实封面与远端 EPUB Range 抽出的真实内嵌封面。
  const resolveCoverUri = useCallback(
    (
      book: BookSourceBookItem,
      sourceIdOverride?: string | null
    ): string | null => {
      const originInfo = bookOriginSourceMap.get(book.id);
      const targetSid = sourceIdOverride ?? originInfo?.sourceId ?? activeSourceId;
      if (!targetSid) return null;
      const targetSource =
        targetSid === activeSourceId
          ? resolvedActiveSource
          : (bookSources.find((s) => s.id === targetSid) ?? null);
      const isPrivate = Boolean(targetSource && targetSource.authType !== 'none');
      if (isPrivate) {
        const cached =
          privateBookCoverDataUris[`${targetSid}:${book.id.trim()}`];
        return isSafeDataImageUri(cached) ? cached : null;
      }
      const catalogCover = getCoverUriForCatalogBook(targetSid, book);
      if (catalogCover) return catalogCover;
      const shelfCover =
        importedBookCoverMap.get(`booksource:${targetSid}:${book.id}`) ??
        importedBookCoverMap.get(book.id);
      if (shelfCover) return shelfCover;
      const dlUrl = book.downloadUrl?.trim();
      if (dlUrl && isRemoteEpubCoverEligibleUrl(dlUrl)) {
        const extracted = remoteEpubCoverUris[dlUrl] ?? getCachedRemoteEpubCover(dlUrl);
        if (extracted && isSafeDataImageUri(extracted)) {
          return extracted;
        }
      }
      return null;
    },
    [
      activeSourceId,
      resolvedActiveSource,
      bookSources,
      bookOriginSourceMap,
      privateBookCoverDataUris,
      getCoverUriForCatalogBook,
      importedBookCoverMap,
      remoteEpubCoverUris,
    ]
  );

  const lastResumeInfo = useMemo(() => {
    if (activeVoiceSessionId) {
      const book = bookShelf.find(b => b.id === voiceBookId);
      if (!book) return null;
      return { book, cardId: null, chapterId: null, chapterTitle: voiceChapterTitle || book.title,
        origin: 'active' as const };
    }
    const latest = mostRecentBookCall(bookShelf, voiceSessions);
    if (latest) return { ...latest, origin: 'call' as const };
    const positions = Object.values(readingProgressByBook)
      .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    for (const progress of positions) {
      const book = bookShelf.find(b => b.id === progress.bookId);
      if (!book) continue;
      const picked = pickFirstContentCardForBook(book, { readingProgress: progress, preferReadingProgress: true });
      if (picked.cardId) return { book, cardId: picked.cardId, chapterId: picked.chapterId,
        chapterTitle: picked.chapterTitle || book.title, origin: 'reading' as const };
    }
    return null;
  }, [activeVoiceSessionId, bookShelf, readingProgressByBook, voiceBookId, voiceChapterTitle, voiceSessions]);

  // 精选池：按用户兴趣排序，并把经典常读与带真封的优质书目自然前置
  const rankedFeaturedPool = useMemo<BookSourceBookItem[]>(() => {
    if (!activeCatalog) return [];
    const usable = activeCatalog.books.filter((b) => b.parseStatus !== 'drm');
    const sourcePool = usable.length > 0 ? usable : activeCatalog.books;
    if (sourcePool.length === 0) return [];
    if (isComicChannel) {
      return sourcePool;
    }

    // 图书频道：先温和按经典度组织基础顺序，再交给 rankBooksByInterests 按兴趣置前
    const classics: BookSourceBookItem[] = [];
    const seen = new Set<string>();
    for (const kw of FEATURED_CLASSIC_KEYWORDS) {
      const found = sourcePool.find(
        (b) => !seen.has(b.id) && b.title.includes(kw)
      );
      if (found) {
        seen.add(found.id);
        classics.push(found);
      }
    }
    const rest = sourcePool.filter((b) => !seen.has(b.id));
    const orderedBase = [...classics, ...rest];
    if (userInterests.length === 0) {
      return orderedBase;
    }
    return rankBooksByInterests(orderedBase, userInterests);
  }, [activeCatalog, isComicChannel, userInterests, bookSourceCoversBySourceId]);

  // 在线漫画追漫状态与观看进度索引（零下载秒开 & 0ms 追漫标记）
  const comicWatchByCompositeKey = useMemo(() => {
    const map = new Map<string, ComicWatchRecord>();
    for (const rec of comicWatchHistory) {
      if (!map.has(rec.key)) map.set(rec.key, rec);
    }
    return map;
  }, [comicWatchHistory]);

  const comicFollowedIdSet = useMemo<Set<string>>(() => {
    const set = new Set<string>();
    if (!activeSourceId) return set;
    for (const rec of comicWatchHistory) {
      if (rec.sourceId === activeSourceId && rec.followed) {
        set.add(rec.bookId);
      }
    }
    return set;
  }, [comicWatchHistory, activeSourceId]);

  // 当前源已入架目录书 ID 集合（在线漫画同时合并 0ms 追漫状态，供筛选器与角标共用）
  const importedCatalogIdSet = useMemo<Set<string>>(() => {
    if (!activeCatalog || !activeSourceId) return new Set<string>();
    const set = findImportedCatalogBookIds(activeCatalog.books, activeSourceId);
    if (comicFollowedIdSet.size > 0) {
      for (const book of activeCatalog.books) {
        if (book.format === 'comic' && comicFollowedIdSet.has(book.id)) {
          set.add(book.id);
        }
      }
    }
    return set;
  }, [
    activeCatalog,
    activeSourceId,
    comicFollowedIdSet,
    knowledgeItems,
    bookShelf,
    findImportedCatalogBookIds,
  ]);

  // Store 2.0 发现引擎：Hero 轮播、主题横向书架/漫架、TOP 9 排行榜
  const heroBooks = useMemo<BookSourceBookItem[]>(
    () =>
      pickStoreHeroItems(rankedFeaturedPool, {
        count: 5,
        isComic: isComicChannel,
      }),
    [rankedFeaturedPool, isComicChannel]
  );

  const heroBookIdSet = useMemo(
    () => new Set(heroBooks.map((b) => b.id)),
    [heroBooks]
  );

  const leadBook = heroBooks[0] ?? null;

  const heroCarouselItems = useMemo<StoreHeroItem[]>(() => {
    return heroBooks.map((book) => {
      const comicMeta = isComicChannel
        ? toComicBadgeMetaLike(book, activeCatalog)
        : undefined;
      const catLabel =
        categoryLabelMap.get(book.categoryId) ??
        DIMENSION_META[book.dimension].label;
      const firstScenario = !isComicChannel
        ? getScenariosForBook({
            source: 'user',
            title: book.title,
            dimension: book.dimension,
            categoryId: book.categoryId,
            userInterests,
          })[0]
        : null;
      return {
        id: book.id,
        title: book.title,
        author: book.author || undefined,
        description:
          book.description?.trim() ||
          firstScenario?.practiceGoal ||
          undefined,
        eyebrow: isComicChannel
          ? [comicMeta?.modeLabel, comicMeta?.languageLabel, comicMeta?.statusLabel]
              .filter(Boolean)
              .join(' · ') || '编辑精选漫画'
          : `为你推荐 · ${catLabel}`,
        badge: isComicChannel ? comicMeta?.statusLabel ?? undefined : catLabel,
        coverUri: resolveCoverUri(book),
        coverColor: resolveDimensionCoverColor(book.dimension, book.coverColor, book.id),
        code: book.code,
        shelved: importedCatalogIdSet.has(book.id),
        book,
        comicMeta,
      };
    });
  }, [
    heroBooks,
    isComicChannel,
    activeCatalog,
    categoryLabelMap,
    userInterests,
    resolveCoverUri,
    importedCatalogIdSet,
  ]);

  const curatedShelves = useMemo(
    () =>
      buildStoreShelves(rankedFeaturedPool, categories, {
        isComic: isComicChannel,
        catalog: activeCatalog,
        excludeIds: heroBookIdSet,
      }),
    [rankedFeaturedPool, categories, isComicChannel, activeCatalog, heroBookIdSet]
  );

  const rankingEntries = useMemo(
    () =>
      buildStoreRankings(rankedFeaturedPool, categories, {
        isComic: isComicChannel,
        limit: 9,
      }),
    [rankedFeaturedPool, categories, isComicChannel]
  );

  const rankingCardEntries = useMemo<StoreRankingCardEntry[]>(() => {
    return rankingEntries.map((entry) => ({
      rank: entry.rank,
      book: entry.book,
      badgeText: entry.badgeText,
      subtitle: entry.subtitle,
      coverUri: resolveCoverUri(entry.book),
      shelved: importedCatalogIdSet.has(entry.book.id),
      comicMeta: isComicChannel
        ? toComicBadgeMetaLike(entry.book, activeCatalog)
        : undefined,
    }));
  }, [
    rankingEntries,
    resolveCoverUri,
    importedCatalogIdSet,
    isComicChannel,
    activeCatalog,
  ]);

  const availableFormatsInCatalog = useMemo<BookSourceFormat[]>(() => {
    const set = new Set<BookSourceFormat>();
    for (const book of rankedFeaturedPool) {
      set.add(book.format);
    }
    return Array.from(set);
  }, [rankedFeaturedPool]);

  const availableComicHintsInCatalog = useMemo<ComicReadingHint[]>(() => {
    if (!isComicChannel) return [];
    const set = new Set<ComicReadingHint>();
    for (const book of rankedFeaturedPool) {
      const hint = extractComicBadgeMeta(book, activeCatalog).readingHint;
      if (hint) set.add(hint);
    }
    return Array.from(set);
  }, [isComicChannel, rankedFeaturedPool, activeCatalog]);

  // 全部书库 / 全部漫画（结合 StoreFilterSortBar 实时筛选与排序 + 渐进式无上限渲染）
  const filteredLibraryBooks = useMemo<BookSourceBookItem[]>(
    () =>
      filterAndSortStoreBooks(
        rankedFeaturedPool,
        filterState,
        importedCatalogIdSet
      ),
    [rankedFeaturedPool, filterState, importedCatalogIdSet]
  );
  const visibleLibraryBooks = useMemo<BookSourceBookItem[]>(
    () => filteredLibraryBooks.slice(0, renderedLibraryCount),
    [filteredLibraryBooks, renderedLibraryCount]
  );
  const visibleLibraryRows = useMemo(
    () => chunkIntoRows(visibleLibraryBooks, gridColumns),
    [visibleLibraryBooks, gridColumns]
  );

  // 当前分类的完整书目列表（支持同套筛选与排序 + 渐进式无上限渲染）
  const activeCategoryBooks = useMemo<BookSourceBookItem[]>(() => {
    if (!activeCatalog || !activeCategory) return [];
    const inCat = activeCatalog.books.filter(
      (b) => b.categoryId === activeCategory.id
    );
    const ordered =
      !isComicChannel && userInterests.length > 0
        ? rankBooksByInterests(inCat, userInterests)
        : inCat;
    return filterAndSortStoreBooks(ordered, filterState, importedCatalogIdSet);
  }, [
    activeCatalog,
    activeCategory,
    isComicChannel,
    userInterests,
    filterState,
    importedCatalogIdSet,
  ]);

  const visibleCategoryBooks = useMemo<BookSourceBookItem[]>(
    () => activeCategoryBooks.slice(0, renderedLibraryCount),
    [activeCategoryBooks, renderedLibraryCount]
  );
  const visibleCategoryRows = useMemo(
    () => chunkIntoRows(visibleCategoryBooks, gridColumns),
    [visibleCategoryBooks, gridColumns]
  );

  // ---- 影视频道发现编排、观看进度、筛选排序与渐进渲染（零总数上限） ----
  const videoWatchByCompositeKey = useMemo(() => {
    const map = new Map<string, VideoWatchRecord>();
    for (const rec of videoWatchHistory) {
      if (!map.has(rec.key)) {
        map.set(rec.key, rec);
      }
    }
    return map;
  }, [videoWatchHistory]);

  const activeVideoWatchById = useMemo(() => {
    const map = new Map<string, VideoWatchRecord>();
    if (!activeVideoSourceId) return map;
    for (const rec of videoWatchHistory) {
      if (rec.sourceId === activeVideoSourceId && !map.has(rec.videoId)) {
        map.set(rec.videoId, rec);
      }
    }
    return map;
  }, [videoWatchHistory, activeVideoSourceId]);

  const unifiedHistoryItems = useMemo<StoreMediaHistoryItem[]>(
    () =>
      buildUnifiedStoreHistory({
        bookShelf,
        readingProgressByBook,
        bookHiddenMap: bookHistoryHiddenMap,
        comicWatchHistory,
        comicSources: comicChannelSources,
        videoWatchHistory,
        videoSources: videoChannelSources,
        activeVideoSourceId: isVideoChannel ? activeVideoSourceId : null,
        dramaSources: dramaChannelSources,
        activeDramaSourceId: isDramaChannel ? activeVideoSourceId : null,
      }),
    [
      bookShelf,
      readingProgressByBook,
      bookHistoryHiddenMap,
      comicWatchHistory,
      comicChannelSources,
      videoWatchHistory,
      videoChannelSources,
      dramaChannelSources,
      isVideoChannel,
      isDramaChannel,
      activeVideoSourceId,
    ]
  );

  const activeChannelHistoryItems = useMemo<StoreMediaHistoryItem[]>(
    () => unifiedHistoryItems.filter((item) => item.kind === activeChannel),
    [unifiedHistoryItems, activeChannel]
  );

  const rawVideoItems = useMemo<MacCmsVideo[]>(
    () => activeVideoData?.items ?? [],
    [activeVideoData]
  );

  // 普通片源/短剧源仅从普通条目中挑选推荐位。
  const safeDiscoveryVideoItems = useMemo<MacCmsVideo[]>(() => {
    if (!isStreamVideoChannel) return [];
    if (resolvedActiveVideoSource?.adult) return rawVideoItems;
    return rawVideoItems.filter((v) => v.rating !== 'adult');
  }, [isStreamVideoChannel, resolvedActiveVideoSource, rawVideoItems]);

  // 进入影视/短剧频道拿到列表后，后台静默做零流量/极轻量预热：
  // Web 端预载 hls.js + 预建 CDN TLS 连接；红果源提前冷启 Rust 引擎并预拉首推剧分集目录。
  const firstDiscoveryVideoId = safeDiscoveryVideoItems[0]?.id ?? '';
  useEffect(() => {
    if (!isStreamVideoChannel || safeDiscoveryVideoItems.length === 0) return;
    warmVideoChannelCatalog(safeDiscoveryVideoItems, { isWeb: Platform.OS === 'web' });
  }, [isStreamVideoChannel, activeVideoSourceId, firstDiscoveryVideoId, safeDiscoveryVideoItems]);

  const visibleVideoCategories = useMemo<MacCmsCategory[]>(() => {
    if (!isStreamVideoChannel || !activeVideoSourceId || activeVideoIsChineseAnimation) return [];
    const baseKey = `${activeVideoSourceId}::`;
    const cats =
      videoCatalogCache[baseKey]?.categories ??
      activeVideoData?.categories ??
      [];
    const dramaCatalog = isDramaChannel && !resolvedActiveVideoSource?.adult;
    return dramaCatalog ? filterDramaCategories(cats, resolvedActiveVideoSource?.catalogUrl ?? '') : (resolvedActiveVideoSource?.adult ? cats : cats.filter((cat) => !cat.adult));
  }, [
    isStreamVideoChannel,
    isDramaChannel,
    activeVideoSourceId,
    activeVideoIsChineseAnimation,
    videoCatalogCache,
    activeVideoData,
    resolvedActiveVideoSource,
  ]);

  const videoSpotlight = useMemo(() => {
    if (!isStreamVideoChannel || videoBrowseMode !== 'vod' || videoCategoryId !== null) return null;
    const candidates = safeDiscoveryVideoItems.slice(0, STORE_RENDER_BATCH_SIZE);
    const playableWithPoster = (video: MacCmsVideo) => Boolean(
      !video.isLive && video.posterUrl && video.lines.some((line) => line.episodes.length > 0)
    );
    return candidates.find((video) => playableWithPoster(video) && video.description) ??
      candidates.find(playableWithPoster) ??
      null;
  }, [isStreamVideoChannel, videoBrowseMode, videoCategoryId, safeDiscoveryVideoItems]);

  const availableVideoYears = useMemo<string[]>(() => {
    if (!isStreamVideoChannel) return [];
    const years = new Set<string>();
    for (const v of rawVideoItems) {
      const y = v.year?.trim();
      if (y && /^\d{4}$/.test(y)) {
        years.add(y);
      }
    }
    return [...years].sort((a, b) => Number(b) - Number(a));
  }, [isStreamVideoChannel, rawVideoItems]);

  const filteredVideoItems = useMemo<MacCmsVideo[]>(() => {
    if (!isStreamVideoChannel) return [];
    const base = rawVideoItems.filter((v) => {
      if (videoFilterState.hasPosterOnly && !v.posterUrl) return false;
      if (
        videoFilterState.year !== 'all' &&
        (v.year?.trim() ?? '') !== videoFilterState.year
      ) {
        return false;
      }
      if (videoFilterState.remarksMode === 'hd') {
        const rem = `${v.remarks ?? ''} ${v.title}`.toLowerCase();
        if (!/(?:\b(?:hd|fhd|uhd|720p|1080p?|2160p?|4k)\b|高清|蓝光|超清)/i.test(rem)) return false;
      } else if (videoFilterState.remarksMode === 'updating') {
        const rem = `${v.remarks ?? ''}`.toLowerCase();
        if (!/(?:更新|连载|第\d+集|ep\d+)/i.test(rem)) return false;
      }
      return true;
    });

    if (videoFilterState.sortBy === 'default') return base;
    return [...base].sort((a, b) => {
      if (videoFilterState.sortBy === 'year') {
        const ya = a.year && /^\d{4}$/.test(a.year.trim()) ? Number(a.year.trim()) : 0;
        const yb = b.year && /^\d{4}$/.test(b.year.trim()) ? Number(b.year.trim()) : 0;
        return yb - ya;
      }
      return a.title.localeCompare(b.title, 'zh-Hans-CN');
    });
  }, [isStreamVideoChannel, rawVideoItems, videoFilterState]);

  const visibleVideoItems = useMemo<MacCmsVideo[]>(
    () => filteredVideoItems.slice(0, renderedLibraryCount),
    [filteredVideoItems, renderedLibraryCount]
  );
  const compactVideo = width < 560;
  const videoGridColumns = videoBrowseMode === 'live' ? (compactVideo ? 2 : isWide ? 4 : 3) : gridColumns;
  const visibleVideoRows = useMemo(
    () => chunkIntoRows(visibleVideoItems, videoGridColumns),
    [visibleVideoItems, videoGridColumns]
  );

  const collectCachedVideosForSource = useCallback(
    (sourceId: string): MacCmsVideo[] => {
      const prefix = `${sourceId}::`;
      const seen = new Set<string>();
      const out: MacCmsVideo[] = [];
      const baseEntry = videoCatalogCache[prefix];
      if (baseEntry) {
        for (const v of baseEntry.items) {
          if (!seen.has(v.id)) {
            seen.add(v.id);
            out.push(v);
          }
        }
      }
      for (const [key, entry] of Object.entries(videoCatalogCache)) {
        if (key === prefix || !key.startsWith(prefix)) continue;
        for (const v of entry.items) {
          if (!seen.has(v.id)) {
            seen.add(v.id);
            out.push(v);
          }
        }
      }
      return out;
    },
    [videoCatalogCache]
  );

  // 影视/短剧频道搜索结果（仅搜索抽屉打开且在对应频道时计算，零空转开销）
  const videoCurrentSearchResults = useMemo<MacCmsVideo[]>(() => {
    if (!searchOpen || !isStreamVideoChannel || !activeVideoSourceId) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return safeDiscoveryVideoItems.slice(0, 12);
    }
    const cachedAll = collectCachedVideosForSource(activeVideoSourceId);
    const localPool = cachedAll.length > 0 ? cachedAll : rawVideoItems;
    const localHits = localPool.filter((v) => {
      if (!resolvedActiveVideoSource?.adult && v.rating === 'adult') return false;
      const hay = `${v.title} ${v.category ?? ''} ${v.actors ?? ''} ${v.director ?? ''} ${v.area ?? ''} ${v.year ?? ''} ${v.remarks ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
    const hasCurrentRemote = Boolean(
      videoCurrentRemoteMeta &&
        videoCurrentRemoteMeta.channel === activeChannel &&
        videoCurrentRemoteMeta.sourceId === activeVideoSourceId &&
        videoCurrentRemoteMeta.query.trim().toLowerCase() === q
    );
    const remoteHits = hasCurrentRemote
      ? (videoCurrentRemoteMap[activeVideoSourceId] ?? [])
      : [];
    if (remoteHits.length === 0) return localHits;
    const seen = new Set(localHits.map((v) => v.id));
    const merged = [...localHits];
    for (const v of remoteHits) {
      if (!seen.has(v.id)) {
        seen.add(v.id);
        merged.push(v);
      }
    }
    return merged;
  }, [
    searchOpen,
    isStreamVideoChannel,
    activeChannel,
    activeVideoSourceId,
    resolvedActiveVideoSource?.adult,
    searchQuery,
    safeDiscoveryVideoItems,
    collectCachedVideosForSource,
    rawVideoItems,
    videoCurrentRemoteMeta,
    videoCurrentRemoteMap,
  ]);

  const videoCrossSourceSearchGroups = useMemo<VideoSearchGroup[]>(() => {
    if (!searchOpen || !isStreamVideoChannel) return [];
    const q = searchQuery.trim().toLowerCase();
    const hasRemote = Boolean(
      q.length > 0 &&
        videoCrossRemoteMeta &&
        videoCrossRemoteMeta.channel === activeChannel &&
        videoCrossRemoteMeta.query.trim().toLowerCase() === q
    );
    const groups: VideoSearchGroup[] = [];
    for (const src of activeStreamChannelSources) {
      if (!q && src.adult && src.id !== activeVideoSourceId) continue;
      const cachedItems = collectCachedVideosForSource(src.id);
      const localHits = q
        ? cachedItems.filter((v) => {
            if (!src.adult && v.rating === 'adult') return false;
            const hay = `${v.title} ${v.category ?? ''} ${v.actors ?? ''} ${v.director ?? ''} ${v.area ?? ''} ${v.year ?? ''} ${v.remarks ?? ''}`.toLowerCase();
            return hay.includes(q);
          })
        : cachedItems.filter((v) => src.adult || v.rating !== 'adult').slice(0, 4);
      const remoteHits = hasRemote ? (videoCrossRemoteMap[src.id] ?? []) : [];
      const seen = new Set<string>();
      const merged: MacCmsVideo[] = [];
      for (const v of [...localHits, ...remoteHits]) {
        if (!seen.has(v.id)) {
          seen.add(v.id);
          merged.push(v);
        }
      }
      if (merged.length > 0) {
        groups.push({ sourceId: src.id, sourceName: src.name, items: merged });
      }
    }
    return groups;
  }, [
    searchOpen,
    isStreamVideoChannel,
    activeChannel,
    searchQuery,
    videoCrossRemoteMeta,
    videoCrossRemoteMap,
    activeStreamChannelSources,
    activeVideoSourceId,
    collectCachedVideosForSource,
  ]);

  const videoCrossSourceTotalHits = useMemo(
    () => videoCrossSourceSearchGroups.reduce((sum, g) => sum + g.items.length, 0),
    [videoCrossSourceSearchGroups]
  );

  const activeVisibleTotalCount = isStreamVideoChannel
    ? filteredVideoItems.length
    : activeTabId === FEATURED_TAB_ID
      ? filteredLibraryBooks.length
      : activeCategoryBooks.length;

  // 切换源/频道/分类/筛选/视图模式时重置渐进渲染批次（滚动可继续加载全部，无总数上限）
  useEffect(() => {
    setRenderedLibraryCount(STORE_RENDER_BATCH_SIZE);
  }, [
    activeSourceId,
    activeVideoSourceId,
    activeTabId,
    videoCategoryId,
    activeChannel,
    filterState,
    videoFilterState,
    libraryViewMode,
  ]);

  // 分类视图「从一个场景开始」（仅图书频道显示，细分分类优先专属情景）
  const categoryScenariosPool = useMemo<DialogueScenarioTemplate[]>(() => {
    if (!activeCategory || isComicChannel) return [];
    const normalizedCatId = activeCategory.id.trim().toLowerCase();
    const dedicated = getScenariosForBook({
      title: activeCategory.label,
      dimension: activeCategory.dimension,
      categoryId: activeCategory.id,
      userInterests,
    }).filter(
      (sc) => sc.categoryId?.trim().toLowerCase() === normalizedCatId
    );
    if (dedicated.length > 0) {
      return dedicated.slice(0, 12);
    }
    return getScenariosForCategory(activeCategory.dimension, 12).filter(
      (sc) => !sc.categoryId
    );
  }, [activeCategory, isComicChannel, userInterests]);

  const visibleCategoryScenarios = useMemo<DialogueScenarioTemplate[]>(() => {
    if (categoryScenariosPool.length === 0) return [];
    const batchSize = 4;
    const totalBatches = Math.max(
      1,
      Math.ceil(categoryScenariosPool.length / batchSize)
    );
    const start = (scenarioBatchIndex % totalBatches) * batchSize;
    const slice = categoryScenariosPool.slice(start, start + batchSize);
    if (slice.length < 3 && categoryScenariosPool.length >= 3) {
      return [
        ...slice,
        ...categoryScenariosPool.slice(
          0,
          Math.min(batchSize, categoryScenariosPool.length) - slice.length
        ),
      ];
    }
    return slice;
  }, [categoryScenariosPool, scenarioBatchIndex]);

  const currentSingleSourceCatalog = activeCatalogEntry?.catalog ?? null;

  const currentSingleSourceCategoryLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    if (!currentSingleSourceCatalog) return map;
    for (const cat of currentSingleSourceCatalog.categories) {
      map.set(cat.id, cat.label);
    }
    return map;
  }, [currentSingleSourceCatalog]);

  // 搜索 Sheet 当前源过滤结果（严格基于当前单源目录 + 当前单源远程检索，避免全站混合浏览时与全源聚合语义冲突）
  const searchResults = useMemo<BookSourceBookItem[]>(() => {
    if (!searchOpen || isStreamVideoChannel) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      if (!isBookAllSourcesActive && rankedFeaturedPool.length > 0) {
        return rankedFeaturedPool.slice(0, 12);
      }
      return (currentSingleSourceCatalog?.books ?? []).slice(0, 12);
    }
    const localMatches = (currentSingleSourceCatalog?.books ?? []).filter((book) => {
      const catLabel =
        currentSingleSourceCategoryLabelMap.get(book.categoryId)?.toLowerCase() ?? '';
      return (
        book.title.toLowerCase().includes(q) ||
        book.author.toLowerCase().includes(q) ||
        book.code.toLowerCase().includes(q) ||
        book.id.toLowerCase().includes(q) ||
        catLabel.includes(q)
      );
    });
    const hasCurrentRemote = Boolean(
      remoteSearchBooks &&
        remoteSearchMeta &&
        remoteSearchMeta.channel === activeChannel &&
        remoteSearchMeta.sourceId === activeSourceId &&
        remoteSearchMeta.query.trim().toLowerCase() === q
    );
    if (!hasCurrentRemote || !remoteSearchBooks || remoteSearchBooks.length === 0) {
      return localMatches;
    }
    const mergedGroups = mergeCrossSourceSearchResults([
      {
        sourceId: activeSourceId ?? 'current',
        sourceName: resolvedActiveSource?.name ?? '当前源',
        mediaKind: isComicChannel ? 'comic' : 'book',
        items: localMatches,
      },
      {
        sourceId: activeSourceId ?? 'current',
        sourceName: resolvedActiveSource?.name ?? '当前源',
        mediaKind: isComicChannel ? 'comic' : 'book',
        items: remoteSearchBooks,
      },
    ]);
    return mergedGroups[0]?.items ?? localMatches;
  }, [
    searchOpen,
    isStreamVideoChannel,
    isBookAllSourcesActive,
    isComicChannel,
    activeChannel,
    activeSourceId,
    resolvedActiveSource?.name,
    currentSingleSourceCatalog,
    currentSingleSourceCategoryLabelMap,
    searchQuery,
    rankedFeaturedPool,
    remoteSearchBooks,
    remoteSearchMeta,
  ]);

  // 搜索 Sheet 全源聚合结果（仅搜索抽屉打开时计算；跨当前频道所有已启用源）
  const crossSourceSearchGroups = useMemo<MergedCrossSourceGroup[]>(() => {
    if (!searchOpen || isStreamVideoChannel) return [];
    const q = searchQuery.trim().toLowerCase();
    const rawGroups: CrossSourceSearchGroup[] = [];
    const hasMatchingRemote = Boolean(
      q.length > 0 &&
        crossSourceRemoteMeta &&
        crossSourceRemoteMeta.channel === activeChannel &&
        crossSourceRemoteMeta.query.trim().toLowerCase() === q
    );

    for (const src of activeChannelSources) {
      const catalog = bookSourceCatalogs[src.id]?.catalog ?? null;
      const mediaKind = resolveSourceMediaKind(src);
      const sourceName = isAdultCuratedSource(src) ? `${src.name} · 18+` : src.name;
      if (catalog && catalog.books.length > 0) {
        const localCatMap = new Map<string, string>();
        for (const cat of catalog.categories) {
          localCatMap.set(cat.id, cat.label);
        }
        const localHits = q
          ? catalog.books.filter((book) => {
              const catLabel =
                localCatMap.get(book.categoryId)?.toLowerCase() ?? '';
              return (
                book.title.toLowerCase().includes(q) ||
                book.author.toLowerCase().includes(q) ||
                book.code.toLowerCase().includes(q) ||
                book.id.toLowerCase().includes(q) ||
                catLabel.includes(q)
              );
            })
          : catalog.books.slice(0, 4);

        if (localHits.length > 0) {
          rawGroups.push({
            sourceId: src.id,
            sourceName,
            mediaKind,
            items: localHits,
          });
        }
      }

      if (hasMatchingRemote) {
        const remoteHits = crossSourceRemoteMap[src.id];
        if (remoteHits && remoteHits.length > 0) {
          rawGroups.push({
            sourceId: src.id,
            sourceName,
            mediaKind,
            items: remoteHits,
          });
        }
      }
    }

    return mergeCrossSourceSearchResults(rawGroups);
  }, [
    searchOpen,
    isStreamVideoChannel,
    activeChannel,
    activeChannelSources,
    bookSourceCatalogs,
    searchQuery,
    crossSourceRemoteMap,
    crossSourceRemoteMeta,
  ]);

  const crossSourceTotalHits = useMemo(
    () => crossSourceSearchGroups.reduce((sum, g) => sum + g.items.length, 0),
    [crossSourceSearchGroups]
  );

  const hasRemoteSearchTemplate = useCallback(
    (sourceId: string | null | undefined): boolean => {
      if (!sourceId) return false;
      const src = activeChannelSources.find((item) => item.id === sourceId);
      if (!src) return false;
      return Boolean(
        resolveEffectiveSearchUrlTemplate(
          src.catalogUrl,
          bookSourceCatalogs[sourceId]?.catalog
        )
      );
    },
    [activeChannelSources, bookSourceCatalogs]
  );

  const unloadedCrossSourceCount = useMemo(
    () =>
      activeChannelSources.filter((src) => !bookSourceCatalogs[src.id]?.catalog)
        .length,
    [activeChannelSources, bookSourceCatalogs]
  );

  const crossSourceRemoteCapableCount = useMemo(
    () =>
      activeChannelSources.filter((src) =>
        Boolean(
          resolveEffectiveSearchUrlTemplate(
            src.catalogUrl,
            bookSourceCatalogs[src.id]?.catalog
          )
        )
      ).length,
    [activeChannelSources, bookSourceCatalogs]
  );

  const canRunRemoteSearchForCurrentScope = useMemo(() => {
    if (isStreamVideoChannel) {
      return searchScope === 'all'
        ? activeStreamChannelSources.length > 0
        : Boolean(resolvedActiveVideoSource);
    }
    if (searchScope === 'all') {
      return crossSourceRemoteCapableCount > 0 || unloadedCrossSourceCount > 0;
    }
    return Boolean(
      activeSourceId &&
        (hasRemoteSearchTemplate(activeSourceId) || !currentSingleSourceCatalog)
    );
  }, [
    isStreamVideoChannel,
    searchScope,
    activeStreamChannelSources.length,
    resolvedActiveVideoSource,
    crossSourceRemoteCapableCount,
    unloadedCrossSourceCount,
    activeSourceId,
    hasRemoteSearchTemplate,
    currentSingleSourceCatalog,
  ]);

  // 当前可见书目集合（仅覆盖实际已渲染批次，避免对 600+ 未渲染书目做同步情景计算与封面预取）
  const visibleCatalogBooks = useMemo<BookSourceBookItem[]>(() => {
    const map = new Map<string, BookSourceBookItem>();
    const add = (book: BookSourceBookItem | null | undefined) => {
      if (book && !map.has(book.id)) {
        map.set(book.id, book);
      }
    };
    add(selectedBook);
    if (activeTabId === FEATURED_TAB_ID) {
      heroBooks.forEach(add);
      curatedShelves.forEach((shelf) => shelf.books.forEach(add));
      rankingEntries.forEach((entry) => add(entry.book));
      visibleLibraryBooks.forEach(add);
    } else {
      visibleCategoryBooks.forEach(add);
    }
    if (searchOpen) {
      searchResults.forEach(add);
      if (searchScope === 'all' && activeSourceId) {
        for (const group of crossSourceSearchGroups) {
          if (group.sourceId === activeSourceId) {
            group.items.forEach(add);
          }
        }
      }
    }
    return Array.from(map.values());
  }, [
    activeTabId,
    heroBooks,
    curatedShelves,
    rankingEntries,
    visibleLibraryBooks,
    visibleCategoryBooks,
    searchOpen,
    searchScope,
    activeSourceId,
    searchResults,
    crossSourceSearchGroups,
    selectedBook,
  ]);

  // 为可见书目预计算首条「能练什么」情景，避免重复扫描（完整透传 categoryId，保障投资理财等细分分类专属匹配）
  const primaryScenarioByBookId = useMemo(() => {
    const map = new Map<string, DialogueScenarioTemplate>();
    for (const book of visibleCatalogBooks) {
      const first = getScenariosForBook({
        source: 'user',
        title: book.title,
        dimension: book.dimension,
        categoryId: book.categoryId,
        userInterests,
      })[0];
      if (first) {
        map.set(book.id, first);
      }
    }
    return map;
  }, [visibleCatalogBooks, userInterests]);

  // 私有鉴权书源：按需为可见书籍与当前详情书拉取安全的 data:image/... 封面（并发受控）
  // 关键防断链与防重复并发设计：
  // 1) 严禁把 privateBookCoverDataUris 放入依赖数组，改用 ref 读取最新缓存快照，避免每张返回就 cancel 整批 worker；
  // 2) 使用单调递增批次代际号 privateCoverBatchSeqRef 与 `${activeSourceId}|${activeCategoryId}|${searchOpen}` 守卫：
  //    分类/搜索快速切换时立即取消旧批次未发起项，并严格跳过已在 privateCoverInFlightRef 中正在请求的 cacheKey；
  // 3) 仅当 worker 真正取出某本书发请求时才登记 inFlight / attempted，队列中未开始的书在切换或滚动取消后仍可立即续拉。
  useEffect(() => {
    if (privateCoverSignatureRef.current !== privateCoverSourceSignature) {
      privateCoverSignatureRef.current = privateCoverSourceSignature;
      privateCoverInFlightRef.current.clear();
      privateCoverAttemptedRef.current.clear();
    }
    const batchSeq = privateCoverBatchSeqRef.current + 1;
    privateCoverBatchSeqRef.current = batchSeq;
    const currentViewKey = privateCoverViewKey;
    privateCoverViewKeyRef.current = currentViewKey;

    if (!isPrivateAuthSource || !activeSourceId) return;

    const cachedCovers = privateBookCoverDataUrisRef.current;
    const pending: Array<{ book: BookSourceBookItem; cacheKey: string }> = [];
    const seenPendingKeys = new Set<string>();
    for (const book of visibleCatalogBooks) {
      const cacheKey = `${activeSourceId}:${book.id.trim()}`;
      if (seenPendingKeys.has(cacheKey)) {
        continue;
      }
      if (isSafeDataImageUri(cachedCovers[cacheKey])) {
        continue;
      }
      if (
        privateCoverInFlightRef.current.has(cacheKey) ||
        privateCoverAttemptedRef.current.has(cacheKey)
      ) {
        continue;
      }
      if (!getCoverUriForCatalogBook(activeSourceId, book)) {
        continue;
      }
      seenPendingKeys.add(cacheKey);
      pending.push({ book, cacheKey });
    }
    if (pending.length === 0) return;

    let cancelled = false;
    let cursor = 0;
    const currentSignature = privateCoverSourceSignature;
    const concurrency = Math.min(4, pending.length);

    const isBatchActive = (): boolean =>
      !cancelled &&
      privateCoverBatchSeqRef.current === batchSeq &&
      privateCoverViewKeyRef.current === currentViewKey &&
      privateCoverSignatureRef.current === currentSignature;

    const runWorker = async () => {
      while (isBatchActive()) {
        const idx = cursor;
        cursor += 1;
        const entry = pending[idx];
        if (!entry) break;
        if (!isBatchActive()) break;
        const { book, cacheKey } = entry;

        if (
          isSafeDataImageUri(privateBookCoverDataUrisRef.current[cacheKey]) ||
          privateCoverInFlightRef.current.has(cacheKey) ||
          privateCoverAttemptedRef.current.has(cacheKey)
        ) {
          continue;
        }

        privateCoverInFlightRef.current.add(cacheKey);
        privateCoverAttemptedRef.current.add(cacheKey);
        try {
          await resolvePrivateBookCover(activeSourceId, book).catch(() => null);
        } finally {
          if (privateCoverSignatureRef.current === currentSignature) {
            privateCoverInFlightRef.current.delete(cacheKey);
          }
        }
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      void runWorker();
    }

    return () => {
      cancelled = true;
      if (privateCoverBatchSeqRef.current === batchSeq) {
        privateCoverBatchSeqRef.current += 1;
      }
    };
  }, [
    isPrivateAuthSource,
    activeSourceId,
    privateCoverSourceSignature,
    privateCoverViewKey,
    visibleCatalogBooks,
    bookSourceCoversBySourceId,
    getCoverUriForCatalogBook,
    resolvePrivateBookCover,
  ]);

  // 针对无独立封面图的公开 EPUB 书源（如 GitHub 中文技术电子书库），
  // 仅对当前屏可见书目按 HTTP Range 局部提取 EPUB 内嵌真实封面（每本仅拉取几十 KB，不下载整书）。
  useEffect(() => {
    if (isPrivateAuthSource || isComicChannel || isVideoChannel || !activeSourceId) return;
    const pendingUrls: string[] = [];
    const seenUrls = new Set<string>();
    for (const book of visibleCatalogBooks) {
      if (pendingUrls.length >= 24) break;
      const dlUrl = book.downloadUrl?.trim();
      if (!dlUrl || seenUrls.has(dlUrl) || !isRemoteEpubCoverEligibleUrl(dlUrl)) continue;
      if (getCoverUriForCatalogBook(activeSourceId, book)) continue;
      if (
        importedBookCoverMap.has(`booksource:${activeSourceId}:${book.id}`) ||
        importedBookCoverMap.has(book.id)
      ) {
        continue;
      }
      const mem = remoteEpubCoverUrisRef.current[dlUrl];
      if (mem) continue;
      const cached = getCachedRemoteEpubCover(dlUrl);
      if (cached !== undefined) {
        if (cached) {
          setRemoteEpubCoverUris((prev) => (prev[dlUrl] ? prev : { ...prev, [dlUrl]: cached }));
        }
        continue;
      }
      if (remoteEpubCoverAttemptedRef.current.has(dlUrl)) continue;
      seenUrls.add(dlUrl);
      pendingUrls.push(dlUrl);
    }
    if (pendingUrls.length === 0) return;

    const controller = new AbortController();
    let cancelled = false;
    let cursor = 0;
    const concurrency = Math.min(3, pendingUrls.length);

    const runWorker = async () => {
      while (!cancelled && !controller.signal.aborted) {
        const idx = cursor;
        cursor += 1;
        const url = pendingUrls[idx];
        if (!url) break;
        if (remoteEpubCoverAttemptedRef.current.has(url)) continue;
        remoteEpubCoverAttemptedRef.current.add(url);
        const extracted = await extractRemoteEpubCover(url, { signal: controller.signal });
        if (cancelled || controller.signal.aborted) {
          remoteEpubCoverAttemptedRef.current.delete(url);
          break;
        }
        if (extracted && isSafeDataImageUri(extracted)) {
          setRemoteEpubCoverUris((prev) =>
            prev[url] === extracted ? prev : { ...prev, [url]: extracted }
          );
        }
      }
    };

    for (let i = 0; i < concurrency; i += 1) {
      void runWorker();
    }

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    isPrivateAuthSource,
    isComicChannel,
    isVideoChannel,
    activeSourceId,
    visibleCatalogBooks,
    getCoverUriForCatalogBook,
    importedBookCoverMap,
  ]);

  // 当前选中详情书/漫画所属源与协议（支持跨源搜索结果打开详情）
  const selectedBookSource = useMemo(() => {
    const targetId = selectedBookSourceId ?? activeSourceId;
    if (!targetId) return resolvedActiveSource;
    return (
      bookSources.find((s) => s.id === targetId) ?? resolvedActiveSource
    );
  }, [selectedBookSourceId, activeSourceId, bookSources, resolvedActiveSource]);

  const selectedBookEffectiveSourceId = selectedBookSource?.id ?? activeSourceId;
  const selectedBookCatalog = selectedBookEffectiveSourceId
    ? (bookSourceCatalogs[selectedBookEffectiveSourceId]?.catalog ?? null)
    : activeCatalog;

  const isSelectedComic = useMemo(
    () =>
      Boolean(
        selectedBook &&
          (isComicBookFormat(selectedBook.format) ||
            activeChannel === 'comic' ||
            isComicProtocol(selectedBookCatalog?.protocol) ||
            (selectedBookSource &&
              resolveSourceMediaKind(selectedBookSource) === 'comic'))
      ),
    [selectedBook, activeChannel, selectedBookCatalog, selectedBookSource]
  );

  const selectedComicProtocol = selectedBook?.format === 'comic' && selectedBookSource
    ? detectComicPreviewProtocol(selectedBook, selectedBookSource, selectedBookCatalog)
    : null;
  const isSelectedOnlineComic = Boolean(selectedComicProtocol);
  const selectedNovelDownloadUrl = selectedBook?.downloadUrl;
  const isSelectedMainlandNovel = Boolean(
    selectedBook?.format === 'txt' && selectedNovelDownloadUrl && isMainlandNovelBookUrl(selectedNovelDownloadUrl)
  );
  const isSelectedChapterLimitedNovel = isSelectedMainlandNovel &&
    Boolean(selectedNovelDownloadUrl && !isCompleteInlineNovelBookUrl(selectedNovelDownloadUrl));
  const canContinueSelectedNovel = Boolean(selectedNovelDownloadUrl &&
    supportsMainlandNovelContinuation(selectedNovelDownloadUrl));
  const mainlandNovelImportHint = isSelectedChapterLimitedNovel
    ? canContinueSelectedNovel
      ? '在线连载 · 按章实时加载，点击任意章节即可阅读'
      : `最多下载 ${MAINLAND_NOVEL_IMPORT_CHAPTER_LIMIT} 个免费章节`
    : undefined;
  const selectedPreviewKey = selectedBook && selectedBookSource
    ? `${selectedBookSource.id}:${selectedBookSource.catalogUrl}:${selectedBook.id}:${selectedBook.downloadUrl ?? selectedBook.path}`
    : '';
  const comicPreview = comicPreviewResult?.key === selectedPreviewKey ? comicPreviewResult.result : null;
  const selectedComicHasNoReadableChapters = Boolean(
    isSelectedOnlineComic && comicPreview && !comicPreview.hasMoreChapters && comicPreview.chapters.length === 0
  );
  const comicPreviewTotalCount = comicPreview?.hasMoreChapters
    ? 0
    : (comicPreview?.chapters.length ?? 0);

  const selectedOnlineComicRecord = useMemo<ComicWatchRecord | null>(() => {
    if (!selectedBook || !selectedBookEffectiveSourceId || !isSelectedOnlineComic) {
      return null;
    }
    return (
      comicWatchByCompositeKey.get(
        `${selectedBookEffectiveSourceId}::${selectedBook.id}`
      ) ?? null
    );
  }, [
    selectedBook,
    selectedBookEffectiveSourceId,
    isSelectedOnlineComic,
    comicWatchByCompositeKey,
  ]);

  const isSelectedOnlineComicFollowed = Boolean(
    selectedOnlineComicRecord?.followed
  );

  const selectedComicMeta = useMemo(
    () =>
      selectedBook && isSelectedComic
        ? extractComicBadgeMeta(selectedBook, selectedBookCatalog)
        : null,
    [selectedBook, isSelectedComic, selectedBookCatalog]
  );

  // 在线漫画先读取真实章节。归档漫画在用户点击页图预览时解析。
  useEffect(() => {
    setComicPreview(null);
    setComicPreviewError(null);
    setComicPreviewLoadingMore(false);
    setComicPreviewLoadMoreError(null);
    if (!selectedBook || !isSelectedOnlineComic || !selectedBookSource) {
      setComicPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    setComicPreviewLoading(true);
    const forceRefresh = comicPreviewRetryTarget.current === selectedPreviewKey;
    comicPreviewRetryTarget.current = null;

    const firstPage = fetchComicChapterPreviewList({
      book: selectedBook,
      source: selectedBookSource,
      catalog: selectedBookCatalog,
      signal: controller.signal,
      forceRefresh,
    });
    const request = { key: selectedPreviewKey, controller, firstPage };
    comicPreviewRequest.current = request;
    void firstPage
      .then((res) => {
        if (controller.signal.aborted) return;
        setComicPreview({ key: selectedPreviewKey, result: res });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setComicPreviewError(
          err instanceof Error && err.message.trim()
            ? err.message
            : '暂时无法拉取在线章节目录，请重试。'
        );
      })
      .finally(() => {
        if (comicPreviewRequest.current === request) comicPreviewRequest.current.firstPage = null;
        if (!controller.signal.aborted) setComicPreviewLoading(false);
      });

    return () => {
      controller.abort();
      if (comicPreviewRequest.current === request) comicPreviewRequest.current = null;
      comicPreviewPagePending.current = false;
    };
  }, [
    selectedBook,
    isSelectedOnlineComic,
    selectedBookSource,
    selectedBookCatalog,
    selectedPreviewKey,
    comicPreviewRetryKey,
  ]);

  const handleLoadMoreComicPreview = async () => {
    const controller = comicPreviewRequest.current?.controller;
    const offset = comicPreview?.nextOffset;
    if (!selectedBook || !selectedBookSource || !controller || controller.signal.aborted ||
        !comicPreview?.hasMoreChapters || offset === undefined || comicPreviewPagePending.current) return;
    comicPreviewPagePending.current = true;
    setComicPreviewLoadingMore(true);
    setComicPreviewLoadMoreError(null);
    try {
      const page = await fetchComicChapterPreviewList({
        book: selectedBook,
        source: selectedBookSource,
        catalog: selectedBookCatalog,
        offset,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setComicPreview((previous) => {
        if (previous?.key !== selectedPreviewKey) return previous;
        const chapterKey = (chapter: ComicPreviewChapter) => selectedComicProtocol === 'mangadex_v5'
          ? (chapter.chapterNumber ?? chapter.id)
          : chapter.id;
        const merged = new Map(previous.result.chapters.map((chapter) => [chapterKey(chapter), chapter]));
        for (const chapter of page.chapters) {
          const key = chapterKey(chapter);
          if (!merged.has(key)) merged.set(key, chapter);
        }
        return {
          key: selectedPreviewKey,
          result: {
            ...page,
            chapters: [...merged.values()],
            hasMoreChapters: page.hasMoreChapters && page.nextOffset !== undefined && page.nextOffset > offset,
          },
        };
      });
    } catch (err: unknown) {
      if (!controller.signal.aborted) setComicPreviewLoadMoreError(
        err instanceof Error && err.message.trim() ? err.message : '未能加载后续章节，请重试。'
      );
    } finally {
      if (comicPreviewRequest.current?.controller === controller) {
        comicPreviewPagePending.current = false;
        setComicPreviewLoadingMore(false);
      }
    }
  };

  const loadSelectedSourcePreview = async (
    signal: AbortSignal,
    onProgress: (ratio: number | null) => void,
    forceRefresh: boolean
  ): Promise<SourcePreviewContent> => {
    if (!selectedBook || !selectedBookSource) throw new Error('请重新选择一本书或漫画。');
    if (selectedComicProtocol) {
      const loadChapters = (offset: number) => fetchComicChapterPreviewList({
        book: selectedBook,
        source: selectedBookSource,
        catalog: selectedBookCatalog,
        offset,
        signal,
        forceRefresh,
      });
      const inFlight = comicPreviewRequest.current;
      const pendingFirstPage = inFlight?.key === selectedPreviewKey ? inFlight.firstPage : null;
      let preview = comicPreview ?? await (pendingFirstPage ?? loadChapters(0));
      let offset = 0;
      while (preview.chapters.length === 0 && preview.hasMoreChapters &&
             preview.nextOffset !== undefined && preview.nextOffset > offset && !signal.aborted) {
        offset = preview.nextOffset;
        preview = await loadChapters(offset);
      }
      if (signal.aborted) throw new Error('已取消预览。');
      const chapter = preview.chapters[0];
      if (!chapter) {
        throw new Error((!preview.hasMoreChapters && preview.note) || '此作品暂时没有可预览的在线章节。');
      }
      const pages = await resolveOnlineComicChapterPages({
        protocol: selectedComicProtocol,
        book: selectedBook,
        source: selectedBookSource,
        chapter,
        dataSaver: true,
        signal,
        forceRefresh,
      });
      return { kind: 'images', pages: pages.filter((page) => page.src || page.fallbackSrc).slice(0, 3), totalPages: pages.length, chapterTitle: chapter.title };
    }

    const sourceService = getAppRuntime().services.bookSource;
    const catalog = selectedBookCatalog ?? (await sourceService.loadCatalog(selectedBookSource.id, { signal })).catalog;
    const request = {
      sourceId: selectedBookSource.id,
      book: selectedBook,
      catalog,
      signal,
      onProgress: (progress: { ratio: number | null }) => onProgress(progress.ratio),
    };
    if (isSelectedComic) return { kind: 'images', ...await sourceService.previewComicArchive(request) };
    return { kind: 'text', ...await sourceService.previewRemoteBook(request) };
  };

  // 当前选中详情书的入架状态与情景
  const selectedBookStatus = useMemo<BookImportStatus | null>(() => {
    if (!selectedBook) return null;
    return findBookImportStatusForCatalogBook(
      selectedBook,
      selectedBookEffectiveSourceId
    );
  }, [
    selectedBook,
    selectedBookEffectiveSourceId,
    knowledgeItems,
    bookShelf,
    findBookImportStatusForCatalogBook,
  ]);

  const selectedBookImportedId =
    detailReadyBookId || selectedBookStatus?.importedBookId || null;

  const selectedBookShelfItem = useMemo<EnhancedBookShelfItem | null>(() => {
    if (!selectedBookImportedId) return null;
    return bookShelf.find((b) => b.id === selectedBookImportedId) ?? null;
  }, [selectedBookImportedId, bookShelf]);

  const selectedBookPickedFirstCard = useMemo(() => {
    if (!selectedBookShelfItem) return null;
    const progress = readingProgressByBook[selectedBookShelfItem.id] ?? null;
    return pickFirstContentCardForBook(selectedBookShelfItem, {
      readingProgress: progress,
      preferReadingProgress: true,
    });
  }, [selectedBookShelfItem, readingProgressByBook]);

  // 若书已在书架，基于已入架真实首章/续读章节 chapterTitle 计算预告情景，确保与对话页 100% 对齐
  const selectedBookScenarios = useMemo<DialogueScenarioTemplate[]>(() => {
    if (!selectedBook) return [];
    const chapterTitle =
      selectedBookPickedFirstCard?.chapterTitle?.trim() || undefined;
    return getScenariosForBook({
      source: 'user',
      title: selectedBook.title,
      dimension: selectedBook.dimension,
      categoryId: selectedBook.categoryId,
      ...(chapterTitle ? { chapterTitle } : {}),
      userInterests,
    }).slice(0, 2);
  }, [selectedBook, selectedBookPickedFirstCard, userInterests]);

  const selectedBookPersonalNoteItem = useMemo<EnhancedBookShelfItem | null>(() => {
    const personalId = selectedBookStatus?.matchedPersonalBookId;
    if (!personalId) return null;
    return bookShelf.find((b) => b.id === personalId) ?? null;
  }, [selectedBookStatus, bookShelf]);

  // 详情页首章默认练习方法前置（已入架用真实首章 + 1 行方法，未入架用首条兴趣匹配情景）
  const selectedBookFirstPractice = useMemo<{
    eyebrow: string;
    heading: string;
    methodLine: string;
  } | null>(() => {
    if (!selectedBook) return null;
    const primaryScenario = selectedBookScenarios[0] ?? null;
    if (selectedBookShelfItem) {
      const progress = readingProgressByBook[selectedBookShelfItem.id] ?? null;
      const picked =
        selectedBookPickedFirstCard ??
        pickFirstContentCardForBook(selectedBookShelfItem, {
          readingProgress: progress,
          preferReadingProgress: true,
        });
      const allCards = selectedBookShelfItem.chapters.flatMap((ch) => ch.cards);
      const pickedCard =
        (picked.cardId
          ? allCards.find((c) => c.id === picked.cardId)
          : null) ??
        allCards[0] ??
        null;
      const isContinuingProgress = Boolean(
        progress?.cardId && picked.cardId && progress.cardId === picked.cardId
      );
      const chapterHeading =
        picked.chapterTitle?.trim() ||
        pickedCard?.chapterTitle?.trim() ||
        pickedCard?.title?.trim() ||
        '正文首章';
      return {
        eyebrow: isContinuingProgress ? '接着上次练' : '本书练习',
        heading: chapterHeading,
        methodLine: extractOneLinePracticeCue(pickedCard, primaryScenario),
      };
    }

    if (primaryScenario) {
      return {
        eyebrow: '练习预览',
        heading: `${primaryScenario.tag}（面对：${primaryScenario.role}）`,
        methodLine: primaryScenario.practiceGoal,
      };
    }
    return null;
  }, [
    selectedBook,
    selectedBookShelfItem,
    selectedBookPickedFirstCard,
    selectedBookScenarios,
    readingProgressByBook,
  ]);

  // 旧版 v5.0 目录结构升级提示（仅已入架书源原书检查）
  const selectedBookUpgradeHint = useMemo<BookStructureUpgradeHint | null>(() => {
    if (
      !selectedBook ||
      !selectedBookEffectiveSourceId ||
      !selectedBookImportedId ||
      isSelectedComic
    ) {
      return null;
    }
    return getBookStructureUpgradeHint(
      selectedBookEffectiveSourceId,
      selectedBook
    );
  }, [
    selectedBook,
    selectedBookEffectiveSourceId,
    selectedBookImportedId,
    isSelectedComic,
    bookShelf,
    knowledgeItems,
    getBookStructureUpgradeHint,
  ]);

  // 切换书源时重置单源搜索、筛选与展开状态
  useEffect(() => {
    setRemoteSearchBooks(null);
    setRemoteSearchMeta(null);
    setActiveTabId(FEATURED_TAB_ID);
    setFilterState(DEFAULT_STORE_FILTER_STATE);
  }, [activeSourceId]);

  const handleSwitchChannel = (nextChannel: StoreTabChannel) => {
    if (nextChannel === activeChannel) return;
    manualChannelPickedRef.current = true;
    setActiveChannel(nextChannel);
    saveStoreSourceSelectionPrefs({ activeChannel: nextChannel });
    setActiveTabId(FEATURED_TAB_ID);
    setFilterState(DEFAULT_STORE_FILTER_STATE);
    setVideoFilterState(DEFAULT_VIDEO_FILTER_STATE);
    clearRemoteSearchResults();
    if (nextChannel === 'video' || nextChannel === 'drama') {
      const candidates = nextChannel === 'drama' ? dramaChannelSources : videoChannelSources;
      const rememberedId = lastSourceIdByChannelRef.current[nextChannel];
      const target =
        (rememberedId
          ? candidates.find((s) => s.id === rememberedId)
          : null) ??
        candidates[0] ??
        null;
      if (target) {
        if (nextChannel === 'drama') setSelectedDramaSourceId(target.id);
        else setSelectedVideoSourceId(target.id);
      }
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    const candidates =
      nextChannel === 'comic' ? comicChannelSources : bookChannelSources;
    const rememberedId =
      (nextChannel === 'comic'
        ? selectedComicChannelSourceId
        : selectedBookChannelSourceId) ??
      lastSourceIdByChannelRef.current[nextChannel];
    const target =
      (rememberedId
        ? candidates.find((s) => s.id === rememberedId)
        : null) ??
      candidates[0] ??
      null;
    if (target) {
      selectBookSource(target.id);
      if (!bookSourceCatalogs[target.id]) {
        void loadBookSourceCatalog(target.id);
      }
    }
    mainScrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const handleSelectChannelSource = (sourceId: string, categoryId?: string | null) => {
    const matchedDrama = dramaChannelSources.find((s) => s.id === sourceId);
    if (matchedDrama) {
      manualChannelPickedRef.current = true;
      lastSourceIdByChannelRef.current.drama = matchedDrama.id;
      setActiveChannel('drama');
      if (categoryId !== undefined || matchedDrama.id !== activeVideoSourceId) {
        setVideoCategory(categoryId ? { sourceId: matchedDrama.id, id: categoryId } : null);
      }
      setSelectedDramaSourceId(matchedDrama.id);
      saveStoreSourceSelectionPrefs({
        activeChannel: 'drama',
        sourceIdByChannel: { drama: matchedDrama.id },
      });
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
      showToast(`已切换剧源：${matchedDrama.name}`, 'info');
      return;
    }
    const matchedVideo = videoChannelSources.find((s) => s.id === sourceId);
    if (matchedVideo) {
      manualChannelPickedRef.current = true;
      lastSourceIdByChannelRef.current.video = matchedVideo.id;
      const mode: VideoBrowseMode =
        matchedVideo.videoProtocol === 'm3u_iptv' ? 'live' : 'vod';
      lastVideoSourceIdByMode.current[mode] = matchedVideo.id;
      setActiveChannel('video');
      if (categoryId !== undefined || matchedVideo.id !== activeVideoSourceId) {
        setVideoCategory(categoryId ? { sourceId: matchedVideo.id, id: categoryId } : null);
      }
      setSelectedVideoSourceId(matchedVideo.id);
      saveStoreSourceSelectionPrefs({
        activeChannel: 'video',
        sourceIdByChannel: { video: matchedVideo.id },
        videoSourceIdByMode: { [mode]: matchedVideo.id },
      });
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
      showToast(`已切换片源：${matchedVideo.name}`, 'info');
      return;
    }
    const target = enabledBookSources.find((s) => s.id === sourceId);
    if (!target) return;
    const targetChannel = resolveStoreChannelForSource(
      target,
      bookSourceCatalogs[target.id]?.catalog
    );
    manualChannelPickedRef.current = true;
    lastSourceIdByChannelRef.current[targetChannel] = target.id;
    if (targetChannel === 'comic') {
      setSelectedComicChannelSourceId(target.id);
    } else if (targetChannel === 'book') {
      setSelectedBookChannelSourceId(target.id);
      setBookBrowseAllSources(false);
    }
    saveStoreSourceSelectionPrefs({
      activeChannel: targetChannel,
      sourceIdByChannel: { [targetChannel]: target.id },
      ...(targetChannel === 'book' ? { bookBrowseAllSources: false } : {}),
    });
    setActiveChannel(targetChannel);
    selectBookSource(target.id);
    if (!bookSourceCatalogs[target.id]) {
      void loadBookSourceCatalog(target.id);
    }
    mainScrollRef.current?.scrollTo({ y: 0, animated: false });
    showToast(`已切换：${target.name}`, 'info');
  };

  const handleChangeVideoMode = (mode: VideoBrowseMode) => {
    if (mode === videoBrowseMode) return;
    const candidates = videoChannelSources.filter((source) =>
      (source.videoProtocol === 'm3u_iptv') === (mode === 'live'));
    const remembered = lastVideoSourceIdByMode.current[mode];
    const target = candidates.find((source) => source.id === remembered) ??
      (mode === 'live' ? candidates.find((source) => !source.adult && source.videoQuality === 'premium') : undefined) ??
      candidates.find((source) => !source.adult) ?? candidates[0];
    if (target) {
      handleSelectChannelSource(target.id);
    } else {
      setSourceMarketVideoFilter(mode === 'live' ? 'video_live_tv' : undefined);
      setSourceMarketMode('discover');
    }
  };

  const handleAddCuratedPreset = async (preset: CuratedSourcePreset, videoTargetCategory?: string) => {
    if (addingPresetId || preset.adapterStatus !== 'ready' || isUnavailableCuratedSource(preset)) return;
    setAddingPresetId(preset.id);
    try {
      const targetChannel = preset.mediaKind;
      const isStreamTarget = targetChannel === 'video' || targetChannel === 'drama';
      const catalogKey = getSourceCatalogKey(preset);
      const existing = bookSources.find((source) => getSourceCatalogKey(source) === catalogKey);
      if (isStreamTarget && existing && !getVideoSourceAccess(existing).canBrowse) {
        throw new Error('已有同地址的来源配置，请在来源管理中检查认证方式。');
      }
      const page = isStreamTarget
        ? await fetchVideoSourceCatalog({
          catalogUrl: preset.catalogUrl,
          page: 1,
          categoryId: videoTargetCategory,
          adultSource: preset.adult,
          skipCategoryHydrate: preset.categoryId === 'video_cn_animation',
        })
        : null;
      if (page && !hasPlayableVideoItems(page.items)) {
        throw new Error(targetChannel === 'drama' ? '该短剧源暂时没有返回可播放的剧集，请稍后重试或换源。' : '该片源暂时没有返回可播放的节目，请稍后重试或换源。');
      }
      const target = existing ?? await saveBookSource({
        name: preset.name,
        catalogUrl: preset.catalogUrl,
        authType: preset.authType,
        enabled: isStreamTarget,
        mediaKind: targetChannel,
      });
      if (!target) {
        throw new Error(useAppStore.getState().bookSourceError || '添加源失败，请稍后重试。');
      }
      if (!page) {
        const catalog = await loadBookSourceCatalog(target.id, { forceRefresh: !target.enabled });
        if (!catalog?.books.length) {
          const catalogErr =
            useAppStore.getState().bookSourceCatalogStatusById[target.id]?.error ||
            '该来源暂时没有返回目录，可以稍后重试或换源。';
          if (!existing) {
            await deleteBookSource(target.id).catch(() => undefined);
          }
          throw new Error(catalogErr);
        }
      }
      if (!target.enabled) {
        const enabled = await saveBookSource({
          id: target.id,
          name: target.name,
          catalogUrl: target.catalogUrl,
          authType: target.authType,
          username: target.username,
          mediaKind: targetChannel,
          enabled: true,
        });
        if (!enabled) {
          throw new Error(useAppStore.getState().bookSourceError || '启用源失败，请稍后重试。');
        }
      }
      const targetSourceId = target.id;
      if (page) {
        setVideoCatalogCache((current) => ({
          ...current,
          [`${targetSourceId}::${videoTargetCategory ?? ''}`]: {
            items: page.items,
            categories: page.categories ?? [],
            unavailableSections: page.unavailableSections,
            page: page.page,
            nextPage: page.nextPage,
            loadedAt: Date.now(),
          },
        }));
      }
      manualChannelPickedRef.current = true;
      lastSourceIdByChannelRef.current[targetChannel] = targetSourceId;
      setActiveChannel(targetChannel);
      setSourceMarketMode(null);
      setSourceMarketVideoFilter(undefined);
      if (targetChannel === 'video' || targetChannel === 'drama') {
        setVideoCategory(videoTargetCategory ? { sourceId: targetSourceId, id: videoTargetCategory } : null);
        if (targetChannel === 'drama') {
          setSelectedDramaSourceId(targetSourceId);
          saveStoreSourceSelectionPrefs({
            activeChannel: 'drama',
            sourceIdByChannel: { drama: targetSourceId },
          });
        } else {
          setSelectedVideoSourceId(targetSourceId);
          const mode: VideoBrowseMode =
            preset.videoProtocol === 'm3u_iptv' ? 'live' : 'vod';
          lastVideoSourceIdByMode.current[mode] = targetSourceId;
          saveStoreSourceSelectionPrefs({
            activeChannel: 'video',
            sourceIdByChannel: { video: targetSourceId },
            videoSourceIdByMode: { [mode]: targetSourceId },
          });
        }
        if (videoTargetCategory) mainScrollRef.current?.scrollTo({ y: 0, animated: false });
      } else {
        if (targetChannel === 'comic') {
          setSelectedComicChannelSourceId(targetSourceId);
        } else {
          setSelectedBookChannelSourceId(targetSourceId);
          setBookBrowseAllSources(false);
        }
        saveStoreSourceSelectionPrefs({
          activeChannel: targetChannel,
          sourceIdByChannel: { [targetChannel]: targetSourceId },
          ...(targetChannel === 'book' ? { bookBrowseAllSources: false } : {}),
        });
        selectBookSource(targetSourceId);
      }
    } finally {
      setAddingPresetId(null);
    }
  };

  const handleBatchAddCuratedPresets = async (
    presets: readonly CuratedSourcePreset[],
    onProgress?: (done: number, total: number) => void
  ) => {
    let added = 0;
    let skipped = 0;
    let failed = 0;
    let firstAddedId: string | null = null;
    let firstAddedChannel: CuratedSourcePreset['mediaKind'] | null = null;

    for (let i = 0; i < presets.length; i += 1) {
      const preset = presets[i]!;
      try {
        if (preset.adapterStatus !== 'ready' || isUnavailableCuratedSource(preset)) {
          skipped += 1;
          onProgress?.(i + 1, presets.length);
          continue;
        }
        const targetChannel = preset.mediaKind;
        const isStreamTarget = targetChannel === 'video' || targetChannel === 'drama';
        const catalogKey = getSourceCatalogKey(preset);
        const latestSources = useAppStore.getState().bookSources;
        const existing = latestSources.find(
          (source) => getSourceCatalogKey(source) === catalogKey
        );
        if (existing?.enabled) {
          skipped += 1;
          onProgress?.(i + 1, presets.length);
          continue;
        }
        if (isStreamTarget && existing && !getVideoSourceAccess(existing).canBrowse) {
          failed += 1;
          onProgress?.(i + 1, presets.length);
          continue;
        }
        const saved = await saveBookSource({
          ...(existing ? { id: existing.id } : {}),
          name: existing?.name ?? preset.name,
          catalogUrl: preset.catalogUrl,
          authType: preset.authType,
          ...(existing?.username ? { username: existing.username } : {}),
          mediaKind: targetChannel,
          enabled: true,
        });
        if (!saved) {
          failed += 1;
        } else {
          added += 1;
          if (!firstAddedId) {
            firstAddedId = saved.id;
            firstAddedChannel = targetChannel;
          }
        }
      } catch {
        failed += 1;
      }
      onProgress?.(i + 1, presets.length);
    }

    if (firstAddedId && firstAddedChannel) {
      if (firstAddedChannel === 'video') {
        if (!selectedVideoSourceId) {
          setSelectedVideoSourceId(firstAddedId);
          saveStoreSourceSelectionPrefs({ sourceIdByChannel: { video: firstAddedId } });
        }
      } else if (firstAddedChannel === 'drama') {
        if (!selectedDramaSourceId) {
          setSelectedDramaSourceId(firstAddedId);
          saveStoreSourceSelectionPrefs({ sourceIdByChannel: { drama: firstAddedId } });
        }
      } else if (firstAddedChannel === 'comic') {
        if (!selectedComicChannelSourceId) {
          setSelectedComicChannelSourceId(firstAddedId);
          saveStoreSourceSelectionPrefs({ sourceIdByChannel: { comic: firstAddedId } });
          selectBookSource(firstAddedId);
        }
      } else if (!selectedBookChannelSourceId && !activeSourceId) {
        setSelectedBookChannelSourceId(firstAddedId);
        saveStoreSourceSelectionPrefs({ sourceIdByChannel: { book: firstAddedId } });
        selectBookSource(firstAddedId);
      }
    }

    if (added > 0) {
      showToast(
        failed > 0
          ? `已一键加入 ${added} 个源（${failed} 个保存失败）`
          : `已一键加入 ${added} 个源`,
        failed > 0 ? 'warning' : 'success'
      );
    } else if (failed > 0) {
      showToast('批量加入失败，请稍后重试。', 'error');
    }

    return { added, skipped, failed };
  };

  const handleOnboardingEnablePreset = async (preset: CuratedSourcePreset) => {
    try {
      await handleAddCuratedPreset(preset);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '启用源失败，请稍后重试。',
        'error'
      );
    }
  };

  const lastSyncedVideoProgressKeyRef = useRef<string>('');

  const handleSaveVideoWatchProgress = useCallback(
    (payload: VideoWatchProgressPayload) => {
      saveVideoWatchRecord(payload);
      // 播放期间每 3 秒静默落盘，仅在切换剧集/影片时刷新 React 状态，避免 9000 行书城页周期性重渲染引起视频卡顿
      const progressKey = `${payload.sourceId}::${payload.videoId}::${payload.episodeId}`;
      if (lastSyncedVideoProgressKeyRef.current !== progressKey) {
        lastSyncedVideoProgressKeyRef.current = progressKey;
        setVideoWatchHistory(loadVideoWatchHistory());
      }
    },
    []
  );

  const handleUpdateVideoSeriesPrefs = useCallback(
    (prefs: VideoSeriesPrefsPatch) => {
      const sid = selectedVideoSourceIdModal ?? activeVideoSourceId;
      if (!sid || !selectedVideo) return;
      const firstLine = selectedVideo.lines[0];
      const firstEp = firstLine?.episodes[0];
      updateVideoSeriesPrefs(sid, selectedVideo.id, prefs, {
        title: selectedVideo.title,
        posterUrl: selectedVideo.posterUrl,
        lineId: firstLine?.id ?? '',
        episodeId: firstEp?.id ?? '',
        episodeTitle: firstEp?.title ?? '',
        episodeIndex: 0,
        rating: selectedVideo.rating,
      });
      setVideoWatchHistory(loadVideoWatchHistory());
    },
    [selectedVideoSourceIdModal, activeVideoSourceId, selectedVideo]
  );

  // 零下载秒开在线流式漫画阅读器（不调用 importBookFromBookSource）
  const openOnlineComicReader = useCallback(
    (
      book: BookSourceBookItem,
      sourceIdOverride?: string | null,
      options?: { chapterIndex?: number; chapterId?: string; pageIndex?: number; chapterPreview?: ComicChapterPreviewResult }
    ) => {
      const targetSourceId = sourceIdOverride ?? activeSourceId;
      if (!targetSourceId) return;
      const saved = getComicWatchRecord(targetSourceId, book.id);
      const hasExplicitChapter = typeof options?.chapterIndex === 'number';
      const initialChapterIndex = hasExplicitChapter
        ? Math.max(0, options.chapterIndex!)
        : (saved?.chapterIndex ?? 0);
      const initialPageIndex =
        typeof options?.pageIndex === 'number'
          ? Math.max(0, options.pageIndex)
          : !hasExplicitChapter && saved
            ? saved.pageIndex
            : 0;
      setSelectedBook(null);
      setSelectedBookSourceId(null);
      setDetailError(null);
      setOnlineComicSession({
        book,
        sourceId: targetSourceId,
        initialChapterIndex,
        initialChapterId: options?.chapterId ?? (!hasExplicitChapter ? saved?.chapterId : undefined),
        initialChapterPreview: options?.chapterPreview,
        initialPageIndex,
      });
    },
    [activeSourceId]
  );

  const handleToggleOnlineComicFollow = useCallback(
    (book: BookSourceBookItem, sourceIdOverride?: string | null) => {
      const targetSourceId = sourceIdOverride ?? activeSourceId;
      if (!targetSourceId) return;
      const catalog = bookSourceCatalogs[targetSourceId]?.catalog ?? null;
      const updated = toggleComicFollow({
        sourceId: targetSourceId,
        bookId: book.id,
        title: book.title,
        author: book.author,
        coverUrl: resolveCoverUri(book, targetSourceId) ?? book.coverUrl ?? null,
        protocol: catalog?.protocol,
        comicReadingHint: book.comicReadingHint,
        downloadUrl: book.downloadUrl,
      });
      setComicWatchHistory(loadComicWatchHistory());
      showToast(
        updated.followed
          ? `已追漫《${book.title}》`
          : `已取消追漫《${book.title}》`,
        'info'
      );
    },
    [activeSourceId, bookSourceCatalogs, resolveCoverUri, showToast]
  );

  const handleSaveOnlineComicProgress = useCallback(
    (payload: OnlineComicProgressPayload) => {
      if (!onlineComicSession) return;
      const { book, sourceId } = onlineComicSession;
      const catalog = bookSourceCatalogs[sourceId]?.catalog ?? null;
      saveComicWatchRecord({
        sourceId,
        bookId: book.id,
        title: book.title,
        author: book.author,
        coverUrl: resolveCoverUri(book, sourceId) ?? book.coverUrl ?? null,
        chapterId: payload.chapterId,
        chapterTitle: payload.chapterTitle,
        chapterIndex: payload.chapterIndex,
        pageIndex: payload.pageIndex,
        totalPages: payload.totalPages,
        protocol: catalog?.protocol,
        comicReadingHint: book.comicReadingHint,
        downloadUrl: book.downloadUrl,
      });
      setComicWatchHistory(loadComicWatchHistory());
    },
    [onlineComicSession, bookSourceCatalogs, resolveCoverUri]
  );

  const openVideoDetail = useCallback(
    (video: MacCmsVideo, sourceIdOverride?: string | null) => {
      const targetSourceId = sourceIdOverride ?? activeVideoSourceId;
      const existingRecord = targetSourceId
        ? (videoWatchByCompositeKey.get(`${targetSourceId}::${video.id}`) ?? null)
        : null;
      // 点击瞬间立刻触发目标集预解析与首片预热，与 Modal 展开动画并行抢出 200ms~1.5s
      warmVideoPlaybackTarget(video, existingRecord, { isWeb: Platform.OS === 'web' });
      setSelectedVideo(video);
      setSelectedVideoSourceIdModal(targetSourceId);
    },
    [activeVideoSourceId, videoWatchByCompositeKey]
  );

  const openHistorySheet = useCallback((filter: StoreHistoryFilter) => {
    setHistorySheetInitialFilter(filter);
    setHistorySheetVisible(true);
  }, []);

  const resumeVideoRecord = useCallback(
    async (
      record: VideoWatchRecord,
      source: (typeof videoChannelSources)[number],
      historyItemId: string
    ): Promise<boolean> => {
      if (videoResumeRequest.current) return false;
      for (const [cacheKey, entry] of Object.entries(videoCatalogCache)) {
        if (cacheKey.startsWith(`${source.id}::`)) {
          const hit = entry.items.find((v) => v.id === record.videoId);
          if (hit) {
            openVideoDetail(hit, source.id);
            return true;
          }
        }
      }
      const controller = new AbortController();
      videoResumeRequest.current = controller;
      setResumingHistoryItemId(historyItemId);
      try {
        const isDramaSrc = resolveSourceMediaKind(source) === 'drama';
        const res = await fetchVideoSourceCatalog({
          catalogUrl: isDramaSrc
            ? buildDramaSearchCatalogUrl(source.catalogUrl)
            : source.catalogUrl,
          page: 1,
          query: record.title,
          adultSource: source.adult,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return false;
        const hit = res.items.find((video) => video.id === record.videoId);
        if (hit) {
          openVideoDetail(hit, source.id);
          return true;
        }
        showToast('未能从片源重新定位该影片，请在片单中重新选择。', 'warning');
        return false;
      } catch {
        if (!controller.signal.aborted) {
          showToast('片源连接失败，请稍后重试。', 'error');
        }
        return false;
      } finally {
        if (videoResumeRequest.current === controller) {
          videoResumeRequest.current = null;
          setResumingHistoryItemId(null);
        }
      }
    },
    [videoCatalogCache, openVideoDetail, showToast]
  );

  const handleResumeHistoryItem = useCallback(
    async (item: StoreMediaHistoryItem) => {
      if (item.kind === 'book' && item.bookTarget) {
        setHistorySheetVisible(false);
        handleOpenBookReader(item.bookTarget.bookId, {
          chapterIndex: item.bookTarget.chapterIndex,
          cardId: item.bookTarget.cardId,
        });
        return;
      }
      if (item.kind === 'comic' && item.comicRecord) {
        const record = item.comicRecord;
        const comicSrc = bookSources.find(
          (s) => s.id === record.sourceId && s.enabled !== false
        );
        if (!comicSrc) {
          showToast('该漫画所属漫源已移除或停用，请重新启用后再续看。', 'warning');
          return;
        }
        const catalog = bookSourceCatalogs[record.sourceId]?.catalog ?? null;
        const matchedBook: BookSourceBookItem =
          catalog?.books.find((b) => b.id === record.bookId) ?? {
            id: record.bookId,
            code: record.bookId,
            title: record.title,
            author: record.author,
            categoryId: 'comic',
            dimension: 'cognition' as Dimension,
            format: 'comic' as BookSourceFormat,
            path: record.bookId,
            sizeBytes: 0,
            coverUrl: record.coverUrl ?? undefined,
            comicReadingHint: record.comicReadingHint,
            downloadUrl: record.downloadUrl,
          };
        setHistorySheetVisible(false);
        openOnlineComicReader(matchedBook, record.sourceId, {
          chapterIndex: record.chapterIndex,
          chapterId: record.chapterId || undefined,
          pageIndex: record.pageIndex,
        });
        return;
      }
      if ((item.kind === 'video' || item.kind === 'drama') && item.videoRecord) {
        const isDramaItem = item.kind === 'drama';
        const src = (isDramaItem ? dramaChannelSources : videoChannelSources).find(
          (s) => s.id === item.videoRecord!.sourceId
        );
        if (!src) {
          showToast(
            isDramaItem
              ? '该短剧所属剧源已移除，请重新添加后再续播。'
              : '该影片所属片源已移除，请重新添加后再续播。',
            'warning'
          );
          return;
        }
        const opened = await resumeVideoRecord(item.videoRecord, src, item.id);
        if (opened) setHistorySheetVisible(false);
      }
    },
    [
      bookSources,
      bookSourceCatalogs,
      openOnlineComicReader,
      videoChannelSources,
      dramaChannelSources,
      resumeVideoRecord,
      showToast,
    ]
  );

  const handleChatHistoryBook = useCallback(
    async (item: StoreMediaHistoryItem) => {
      if (item.kind !== 'book' || !item.bookTarget) return;
      setHistorySheetVisible(false);
      try {
        await selectDialogueBookTarget(
          {
            bookId: item.bookTarget.bookId,
            bookTitle: item.title,
            chapterId: null,
            chapterTitle: item.bookTarget.chapterTitle,
            cardId: item.bookTarget.cardId,
          },
          'section_only'
        );
        router.navigate('/(tabs)?channel=voice' as Href);
      } catch {
        showToast('这节内容已变化，请重新选择练习章节。', 'error');
      }
    },
    [selectDialogueBookTarget, router, showToast]
  );

  const handleRemoveHistoryItem = useCallback(
    (item: StoreMediaHistoryItem) => {
      if (item.kind === 'book' && item.bookTarget) {
        setBookHistoryHiddenMap(
          hideBookFromHistory(item.bookTarget.bookId, item.updatedAtMs)
        );
      } else if (item.kind === 'comic' && item.comicRecord) {
        removeComicWatchRecord(item.comicRecord.sourceId, item.comicRecord.bookId);
        setComicWatchHistory(loadComicWatchHistory());
      } else if ((item.kind === 'video' || item.kind === 'drama') && item.videoRecord) {
        removeVideoWatchRecord(item.videoRecord.sourceId, item.videoRecord.videoId);
        setVideoWatchHistory(loadVideoWatchHistory());
      }
      showToast(`已从历史移除《${item.title}》`, 'info');
    },
    [showToast]
  );

  const handleClearHistoryFilter = useCallback(
    (filter: StoreHistoryFilter) => {
      const targets =
        filter === 'all'
          ? unifiedHistoryItems
          : unifiedHistoryItems.filter((item) => item.kind === filter);
      const booksToHide = targets
        .filter((item) => item.kind === 'book' && item.bookTarget)
        .map((item) => ({
          bookId: item.bookTarget!.bookId,
          updatedAtMs: item.updatedAtMs,
        }));
      if (booksToHide.length > 0) {
        setBookHistoryHiddenMap(hideBooksFromHistory(booksToHide));
      }
      if (filter === 'all' || filter === 'comic') {
        clearComicWatchHistory();
        setComicWatchHistory(loadComicWatchHistory());
      }
      if (filter === 'all' || filter === 'video' || filter === 'drama') {
        const visibleVideos = targets.filter(
          (item) => (item.kind === 'video' || item.kind === 'drama') && item.videoRecord
        );
        if (filter === 'all' && visibleVideos.length === videoWatchHistory.length) {
          clearVideoWatchHistory();
        } else {
          for (const item of visibleVideos) {
            removeVideoWatchRecord(item.videoRecord!.sourceId, item.videoRecord!.videoId);
          }
        }
        setVideoWatchHistory(loadVideoWatchHistory());
      }
      const label =
        filter === 'book'
          ? '图书'
          : filter === 'comic'
            ? '漫画'
            : filter === 'video'
              ? '影视'
              : filter === 'drama'
                ? '短剧'
                : '全部';
      showToast(`已清空${label}历史记录`, 'info');
    },
    [unifiedHistoryItems, videoWatchHistory.length, showToast]
  );

  const handleLoadMoreVideoPage = async () => {
    if (
      !resolvedActiveVideoSource ||
      !activeVideoCacheKey ||
      !activeVideoData ||
      activeVideoData.nextPage === null ||
      (videoPageRequest.current && !videoPageRequest.current.signal.aborted)
    ) {
      return;
    }
    const controller = new AbortController();
    videoPageRequest.current = controller;
    setVideoLoadingMore(true);
    try {
      const nextPageNum = activeVideoData.nextPage;
      const res = await fetchVideoSourceCatalog({
        catalogUrl: resolvedActiveVideoSource.catalogUrl,
        page: nextPageNum,
        categoryId: videoCategoryId ?? undefined,
        adultSource: resolvedActiveVideoSource.adult,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setVideoCatalogCache((prev) => {
        const existing = prev[activeVideoCacheKey];
        if (!existing) return prev;
        if (res.unavailableSections?.length) {
          return {
            ...prev,
            [activeVideoCacheKey]: {
              ...existing,
              nextPage: null,
              unavailableSections: res.unavailableSections,
            },
          };
        }
        const seen = new Set(existing.items.map((i) => i.id));
        const appended = [...existing.items];
        for (const item of res.items) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            appended.push(item);
          }
        }
        return {
          ...prev,
          [activeVideoCacheKey]: {
            items: appended,
            categories:
              existing.categories.length > 0
                ? existing.categories
                : (res.categories ?? []),
            page: res.page,
            nextPage: res.nextPage,
            loadedAt: Date.now(),
          },
        };
      });
      if (!res.unavailableSections?.length) {
        setRenderedLibraryCount((prev) => prev + STORE_RENDER_BATCH_SIZE);
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        showToast(err instanceof Error ? err.message : '加载下一页片单失败', 'error');
      }
    } finally {
      if (videoPageRequest.current === controller) {
        videoPageRequest.current = null;
        setVideoLoadingMore(false);
      }
    }
  };

  const scrollToSection = useCallback((section: 'shelves' | 'rankings' | 'library') => {
    const y =
      section === 'shelves'
        ? shelvesYRef.current
        : section === 'rankings'
          ? rankingsYRef.current
          : libraryYRef.current;
    mainScrollRef.current?.scrollTo({
      y: Math.max(0, y - 12),
      animated: !reduceMotion,
    });
  }, [reduceMotion]);

  const comicOnboardingPresets = useMemo(getComicQuickStartPresets, []);

  const videoOnboardingPresets = useMemo<CuratedSourcePreset[]>(() => {
    const available = getCuratedPresetsByMediaKind('video');
    const result: CuratedSourcePreset[] = [];
    for (const presetId of VIDEO_ONBOARDING_PRESET_IDS) {
      const found = available.find(
        (p) => p.id === presetId && p.adapterStatus === 'ready' && !p.adult
      );
      if (found) result.push(found);
    }
    return result;
  }, []);

  const dramaOnboardingPresets = useMemo<CuratedSourcePreset[]>(() => {
    const available = getCuratedPresetsByMediaKind('drama');
    const result: CuratedSourcePreset[] = [];
    for (const presetId of DRAMA_ONBOARDING_PRESET_IDS) {
      const found = available.find(
        (p) => p.id === presetId && p.adapterStatus === 'ready' && !p.adult
      );
      if (found) result.push(found);
    }
    return result;
  }, []);

  const quickLinkItems = useMemo<StoreQuickLinkItem[]>(() => {
    if (isComicChannel) {
      return [
        {
          id: 'comic-ranking',
          label: '漫源排行',
          sublabel: '人气漫画',
          icon: 'ranking',
          onPress: () => scrollToSection('rankings'),
        },
        {
          id: 'comic-webtoon',
          label: '条漫专场',
          sublabel: '竖屏畅滑',
          icon: 'webtoon',
          onPress: () => {
            setFilterState((prev) => ({
              ...prev,
              comicHint: prev.comicHint === 'webtoon' ? 'all' : 'webtoon',
            }));
            scrollToSection('library');
          },
        },
        {
          id: 'comic-all',
          label: '全部漫画',
          sublabel: '浏览目录',
          icon: 'library',
          onPress: () => scrollToSection('library'),
        },
        {
          id: 'comic-market',
          label: '发现漫源',
          sublabel: '一键订阅',
          icon: 'source',
          onPress: () => setSourceMarketMode('discover'),
        },
      ];
    }
    return [
      {
        id: 'book-ranking',
        label: '人气榜单',
        sublabel: 'TOP 9',
        icon: 'ranking',
        onPress: () => scrollToSection('rankings'),
      },
      {
        id: 'book-shelves',
        label: '专题书单',
        sublabel: curatedShelves.length > 0 ? `${curatedShelves.length} 组` : '精选',
        icon: 'shelves',
        onPress: () => scrollToSection('shelves'),
      },
      {
        id: 'book-all',
        label: '全部书库',
        sublabel: activeCatalog
          ? activeCatalog.totalResults && activeCatalog.totalResults > activeCatalog.books.length
            ? `约 ${activeCatalog.totalResults.toLocaleString('zh-CN')} 本`
            : activeCatalog.nextPageUrl || activeCatalog.categories.some((cat) => Boolean(cat.nextPageUrl))
              ? `${activeCatalog.books.length}+ 本`
              : `${activeCatalog.books.length} 本`
          : '筛选',
        icon: 'library',
        onPress: () => scrollToSection('library'),
      },
      {
        id: 'book-market',
        label: '发现书源',
        sublabel: 'OPDS 精选',
        icon: 'source',
        onPress: () => setSourceMarketMode('discover'),
      },
    ];
  }, [
    isComicChannel,
    activeCatalog,
    curatedShelves.length,
    scrollToSection,
  ]);

  const handleLoadMoreRemoteBooks = async () => {
    if (bookSourceLoadingMore || !activeRemoteNextPageUrl) {
      return;
    }
    if (isBookAllSourcesActive) {
      if (activeCategory?.id.startsWith('agg-src:')) {
        const targetSid = activeCategory.id.slice('agg-src:'.length);
        await loadMoreBookSourceCatalog(targetSid);
        return;
      }
      const batch = aggregatedBookView.nextPageSourceIds.slice(0, 3);
      if (batch.length === 0) return;
      await Promise.allSettled(
        batch.map((sid) => loadMoreBookSourceCatalog(sid))
      );
      return;
    }
    if (!activeSourceId) return;
    await loadMoreBookSourceCatalog(
      activeSourceId,
      activeRemoteCategoryId ? { categoryId: activeRemoteCategoryId } : undefined
    );
  };

  // 滚动接近底部时先渐进展开下一批已载入内容（无上限），全部展示后再自动续载远程分页下一页
  const handleStoreScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
    const distanceToBottom =
      contentSize.height - (layoutMeasurement.height + contentOffset.y);
    if (distanceToBottom > 650) {
      return;
    }

    const now = Date.now();
    if (renderedLibraryCount < activeVisibleTotalCount) {
      if (now - lastLocalRevealAtRef.current < 180) {
        return;
      }
      lastLocalRevealAtRef.current = now;
      setRenderedLibraryCount((prev) =>
        Math.min(activeVisibleTotalCount, prev + STORE_RENDER_BATCH_SIZE)
      );
      return;
    }

    if (isStreamVideoChannel) {
      if (
        !activeVideoData ||
        activeVideoData.nextPage === null ||
        videoLoadingMore
      ) {
        return;
      }
      if (now - lastAutoPageTriggerAtRef.current < 1200) {
        return;
      }
      lastAutoPageTriggerAtRef.current = now;
      void handleLoadMoreVideoPage();
      return;
    }

    if (
      !activeRemoteNextPageUrl ||
      bookSourceLoadingMore ||
      (isComicChannel && activeCatalogStatus?.error) ||
      !activeSourceId
    ) {
      return;
    }
    if (now - lastAutoPageTriggerAtRef.current < 1200) {
      return;
    }
    lastAutoPageTriggerAtRef.current = now;
    void handleLoadMoreRemoteBooks();
  };

  const handleRemoteSearchSubmit = async (overrideQuery?: string) => {
    const cleanQuery = (overrideQuery ?? searchQuery).trim();
    if (!cleanQuery) {
      return;
    }
    remoteSearchAbortRef.current?.abort();
    const controller = new AbortController();
    remoteSearchAbortRef.current = controller;
    const { signal } = controller;
    const seq = ++remoteSearchSeqRef.current;
    const capturedChannel = activeChannel;

    if (isStreamVideoChannel) {
      const targetSources =
        searchScope === 'all'
          ? activeStreamChannelSources
          : resolvedActiveVideoSource
            ? [resolvedActiveVideoSource]
            : [];
      if (targetSources.length === 0) return;
      setRemoteSearching(true);

      const searchOneVideoSource = async (
        src: (typeof activeStreamChannelSources)[number]
      ): Promise<MacCmsVideo[]> => {
        const primaryUrl = isDramaChannel
          ? buildDramaSearchCatalogUrl(src.catalogUrl)
          : src.catalogUrl;
        const primaryRes = await fetchVideoSourceCatalog({
          catalogUrl: primaryUrl,
          page: 1,
          query: cleanQuery,
          adultSource: src.adult,
          signal,
        });
        let items =
          !src.adult
            ? primaryRes.items.filter((v) => v.rating !== 'adult')
            : primaryRes.items;
        // 影视分区源（如国漫 ?t=301）在分区内搜不到时，自动退回全站检索一次（非成人源仍严格过滤成人条目）
        if (!isDramaChannel && items.length === 0 && src.videoProtocol !== 'm3u_iptv') {
          const fallbackUrl = buildVideoFallbackSearchCatalogUrl(src.catalogUrl);
          if (fallbackUrl) {
            const fallbackRes = await fetchVideoSourceCatalog({
              catalogUrl: fallbackUrl,
              page: 1,
              query: cleanQuery,
              adultSource: src.adult,
              signal,
            });
            items = !src.adult
              ? fallbackRes.items.filter((v) => v.rating !== 'adult')
              : fallbackRes.items;
          }
        }
        return items;
      };

      try {
        if (searchScope === 'all') {
          const nextMap: Record<string, MacCmsVideo[]> = {};
          let searchedCount = 0;
          let failedCount = 0;
          const batchSize = 5;
          for (let start = 0; start < targetSources.length; start += batchSize) {
            if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
            const batch = targetSources.slice(start, start + batchSize);
            const settled = await Promise.allSettled(
              batch.map(async (src) => ({
                sourceId: src.id,
                items: await searchOneVideoSource(src),
              }))
            );
            if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
            for (const item of settled) {
              if (item.status === 'fulfilled') {
                searchedCount += 1;
                if (item.value.items.length > 0) {
                  nextMap[item.value.sourceId] = item.value.items;
                }
              } else {
                failedCount += 1;
              }
            }
            setVideoCrossRemoteMap({ ...nextMap });
            setVideoCrossRemoteMeta({
              channel: capturedChannel,
              query: cleanQuery,
              searchedCount,
              failedCount,
            });
          }
        } else {
          const target = targetSources[0]!;
          try {
            const items = await searchOneVideoSource(target);
            if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
            setVideoCurrentRemoteMap({ [target.id]: items });
            setVideoCurrentRemoteMeta({
              channel: capturedChannel,
              sourceId: target.id,
              query: cleanQuery,
              failed: false,
            });
          } catch {
            if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
            setVideoCurrentRemoteMap({});
            setVideoCurrentRemoteMeta({
              channel: capturedChannel,
              sourceId: target.id,
              query: cleanQuery,
              failed: true,
            });
          }
        }
      } finally {
        if (seq === remoteSearchSeqRef.current) {
          setRemoteSearching(false);
        }
      }
      return;
    }

    if (searchScope === 'all') {
      const searchableSources = activeChannelSources.filter((src) =>
        hasRemoteSearchTemplate(src.id)
      );
      const unloadedOtherSources = activeChannelSources.filter(
        (src) => !hasRemoteSearchTemplate(src.id) && !bookSourceCatalogs[src.id]?.catalog
      );
      const loadedLocalOnlyCount = activeChannelSources.filter(
        (src) => !hasRemoteSearchTemplate(src.id) && Boolean(bookSourceCatalogs[src.id]?.catalog)
      ).length;
      if (searchableSources.length === 0 && unloadedOtherSources.length === 0) {
        return;
      }
      setRemoteSearching(true);
      try {
        const nextMap: Record<string, BookSourceBookItem[]> = {};
        let remoteSearchedCount = 0;
        let failedCount = 0;
        let localOnlyCount = loadedLocalOnlyCount;
        const batchSize = 4;

        for (let index = 0; index < searchableSources.length; index += batchSize) {
          if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
          const settled = await Promise.allSettled(
            searchableSources.slice(index, index + batchSize).map(async (src) => {
              const res = await searchBookSourceRemote(src.id, cleanQuery, {
                silent: true,
                signal,
              });
              return { sourceId: src.id, ok: res !== null, books: res?.books ?? [] };
            })
          );
          if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
          for (const item of settled) {
            if (item.status === 'fulfilled' && item.value.ok) {
              remoteSearchedCount += 1;
              if (item.value.books.length > 0) {
                nextMap[item.value.sourceId] = item.value.books;
              }
            } else {
              failedCount += 1;
            }
          }
          setCrossSourceRemoteMap({ ...nextMap });
          setCrossSourceRemoteMeta({
            channel: capturedChannel,
            query: cleanQuery,
            remoteSearchedCount,
            localOnlyCount,
            failedCount,
          });
        }

        // 对未静态识别出远程搜索模板且尚未加载目录的源（含图书与漫画、自定义 OPDS 等）自动补拉目录；
        // 若目录声明了 searchUrlTemplate，则立即追加在线全库检索，否则自动纳入本地目录搜索。
        for (let index = 0; index < unloadedOtherSources.length; index += 3) {
          if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
          const batch = unloadedOtherSources.slice(index, index + 3);
          const loadedBatch = await Promise.allSettled(
            batch.map(async (src) => ({
              src,
              catalog: await loadBookSourceCatalog(src.id),
            }))
          );
          if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
          const discoveredRemoteSources: typeof batch = [];
          for (const entry of loadedBatch) {
            if (entry.status !== 'fulfilled' || !entry.value.catalog) {
              failedCount += 1;
              continue;
            }
            if (entry.value.catalog.searchUrlTemplate?.trim()) {
              discoveredRemoteSources.push(entry.value.src);
            } else {
              localOnlyCount += 1;
            }
          }
          if (discoveredRemoteSources.length > 0) {
            const remoteFollowup = await Promise.allSettled(
              discoveredRemoteSources.map(async (src) => {
                const res = await searchBookSourceRemote(src.id, cleanQuery, {
                  silent: true,
                  signal,
                });
                return { sourceId: src.id, ok: res !== null, books: res?.books ?? [] };
              })
            );
            if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
            for (const item of remoteFollowup) {
              if (item.status === 'fulfilled' && item.value.ok) {
                remoteSearchedCount += 1;
                if (item.value.books.length > 0) {
                  nextMap[item.value.sourceId] = item.value.books;
                }
              } else {
                failedCount += 1;
              }
            }
          }
          setCrossSourceRemoteMap({ ...nextMap });
          setCrossSourceRemoteMeta({
            channel: capturedChannel,
            query: cleanQuery,
            remoteSearchedCount,
            localOnlyCount,
            failedCount,
          });
        }

        if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
        setCrossSourceRemoteMap({ ...nextMap });
        setCrossSourceRemoteMeta({
          channel: capturedChannel,
          query: cleanQuery,
          remoteSearchedCount,
          localOnlyCount,
          failedCount,
        });
      } finally {
        if (seq === remoteSearchSeqRef.current) {
          setRemoteSearching(false);
        }
      }
      return;
    }

    if (!activeSourceId) {
      return;
    }
    const targetSourceId = activeSourceId;
    let canRemoteSearchCurrent = hasRemoteSearchTemplate(targetSourceId);
    const needsInitialLoad = !bookSourceCatalogs[targetSourceId]?.catalog;
    if (!canRemoteSearchCurrent && !needsInitialLoad) {
      return;
    }
    setRemoteSearching(true);
    try {
      if (!canRemoteSearchCurrent && needsInitialLoad) {
        const loaded = await loadBookSourceCatalog(targetSourceId);
        if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
        canRemoteSearchCurrent = Boolean(loaded?.searchUrlTemplate?.trim());
        if (!canRemoteSearchCurrent) {
          return;
        }
      }
      const res = await searchBookSourceRemote(targetSourceId, cleanQuery, {
        silent: true,
        signal,
      });
      if (seq !== remoteSearchSeqRef.current || signal.aborted) return;
      if (res) {
        setRemoteSearchBooks(res.books);
        setRemoteSearchMeta({
          channel: capturedChannel,
          sourceId: targetSourceId,
          query: cleanQuery,
          failed: false,
        });
      } else {
        setRemoteSearchBooks([]);
        setRemoteSearchMeta({
          channel: capturedChannel,
          sourceId: targetSourceId,
          query: cleanQuery,
          failed: true,
        });
      }
    } finally {
      if (seq === remoteSearchSeqRef.current) {
        setRemoteSearching(false);
      }
    }
  };

  // 全四频道（图书 / 漫画 / 影视 / 短剧）输入满 2 个字时自动防抖触发远程检索，切换范围或源时自动补搜
  useEffect(() => {
    if (!searchOpen) return;
    const cleanQuery = searchQuery.trim();
    if (cleanQuery.length < 2) return;
    if (!canRunRemoteSearchForCurrentScope) return;
    const normalizedQuery = cleanQuery.toLowerCase();
    const alreadySearched = isStreamVideoChannel
      ? searchScope === 'all'
        ? Boolean(
            videoCrossRemoteMeta &&
              videoCrossRemoteMeta.channel === activeChannel &&
              videoCrossRemoteMeta.query.trim().toLowerCase() === normalizedQuery
          )
        : Boolean(
            videoCurrentRemoteMeta &&
              videoCurrentRemoteMeta.channel === activeChannel &&
              videoCurrentRemoteMeta.sourceId === activeVideoSourceId &&
              videoCurrentRemoteMeta.query.trim().toLowerCase() === normalizedQuery
          )
      : searchScope === 'all'
        ? Boolean(
            crossSourceRemoteMeta &&
              crossSourceRemoteMeta.channel === activeChannel &&
              crossSourceRemoteMeta.query.trim().toLowerCase() === normalizedQuery
          )
        : Boolean(
            remoteSearchMeta &&
              remoteSearchMeta.channel === activeChannel &&
              remoteSearchMeta.sourceId === activeSourceId &&
              remoteSearchMeta.query.trim().toLowerCase() === normalizedQuery
          );
    if (alreadySearched) return;
    const timer = setTimeout(() => {
      void handleRemoteSearchSubmit();
    }, 420);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    searchOpen,
    activeChannel,
    isStreamVideoChannel,
    searchQuery,
    searchScope,
    activeSourceId,
    activeVideoSourceId,
    canRunRemoteSearchForCurrentScope,
    videoCrossRemoteMeta,
    videoCurrentRemoteMeta,
    crossSourceRemoteMeta,
    remoteSearchMeta,
  ]);

  const openBookDetail = (
    book: BookSourceBookItem,
    sourceIdOverride?: string | null
  ) => {
    const resolvedSid =
      sourceIdOverride ?? bookOriginSourceMap.get(book.id)?.sourceId ?? activeSourceId;
    setSelectedBook(book);
    setSelectedBookSourceId(resolvedSid);
    setDetailDescExpanded(false);
    setDetailTechExpanded(false);
    setDetailError(null);
    setDetailReadyBookId(null);
    setUpgradeFeedback(null);
    setRetryingPrivateCover(false);
    resetBookSourceDownloadStage();
  };

  const closeBookDetail = () => {
    if (
      addingToShelf ||
      startingDialogue ||
      usingPersonalNote ||
      upgradingStructure
    ) {
      return;
    }
    setSelectedBook(null);
    setSelectedBookSourceId(null);
    setDetailError(null);
    setDetailReadyBookId(null);
    setUpgradeFeedback(null);
    setRetryingPrivateCover(false);
    resetBookSourceDownloadStage();
  };

  const handleOpenBookReader = (
    bookId: string,
    options?: { chapterIndex?: number; cardId?: string | null }
  ) => {
    setSelectedBook(null);
    setSelectedBookSourceId(null);
    setDetailReadyBookId(null);
    setUpgradeFeedback(null);
    const queryParts: string[] = [];
    if (
      typeof options?.chapterIndex === 'number' &&
      Number.isInteger(options.chapterIndex) &&
      options.chapterIndex >= 0
    ) {
      queryParts.push(`chapterIndex=${encodeURIComponent(String(options.chapterIndex))}`);
    }
    if (options?.cardId?.trim()) {
      queryParts.push(`cardId=${encodeURIComponent(options.cardId.trim())}`);
    }
    const suffix = queryParts.length > 0 ? `?${queryParts.join('&')}` : '';
    router.push(`/book/${encodeURIComponent(bookId)}${suffix}` as Href);
  };

  // 传递已加载的真实目录和章节 ID，保持预览与阅读器的章节一致。
  const handleSelectComicChapter = (
    chapter: ComicPreviewChapterItem,
    index: number
  ) => {
    if (
      !selectedBook ||
      !selectedBookSource ||
      !isSelectedOnlineComic ||
      addingToShelf ||
      startingDialogue ||
      usingPersonalNote ||
      upgradingStructure
    ) {
      return;
    }

    openOnlineComicReader(selectedBook, selectedBookSource.id, {
      chapterIndex: index,
      chapterId: chapter.id,
      chapterPreview: comicPreview ?? undefined,
      pageIndex: 0,
    });
  };

  // 「继续上次聊」跳回对话 tab 并保持原书原章
  const handleContinueLastChat = async () => {
    if (!lastResumeInfo || resumingLastChat) return;
    setResumingLastChat(true);
    try {
      if (lastResumeInfo.origin !== 'active') {
        await selectDialogueBookTarget({
          bookId: lastResumeInfo.book.id,
          bookTitle: lastResumeInfo.book.title,
          chapterId: lastResumeInfo.chapterId,
          chapterTitle: lastResumeInfo.chapterTitle,
          cardId: lastResumeInfo.cardId,
        }, 'section_only');
      }
      router.navigate('/(tabs)?channel=voice' as Href);
    } catch {
      showToast('这节内容已变化，请重新选择练习章节。', 'error');
    } finally {
      setResumingLastChat(false);
    }
  };

  // 动作 1：加入书架 / 追漫架（与「用这本对话」共用唯一统一入口 importBookFromBookSource）
  const handleAddSelectedBookToShelf = async (openAfterImport = false) => {
    const targetSource = selectedBookSource ?? resolvedActiveSource;
    if (
      !selectedBook ||
      !targetSource ||
      addingToShelf ||
      startingDialogue ||
      usingPersonalNote ||
      upgradingStructure
    ) {
      return;
    }

    const existingId =
      detailReadyBookId || selectedBookStatus?.importedBookId || null;
    if (existingId) {
      handleOpenBookReader(existingId);
      return;
    }

    setAddingToShelf(true);
    setDetailError(null);
    try {
      const imported = await importBookFromBookSource({
        sourceId: targetSource.id,
        book: selectedBook,
      });
      if (!imported.ok || !imported.bookId) {
        setDetailError(
          imported.message ||
            useAppStore.getState().bookSourceError ||
            `加入《${selectedBook.title}》失败，请检查网络或稍后重试。`
        );
        return;
      }

      if (openAfterImport) {
        handleOpenBookReader(imported.bookId);
        return;
      }
      setDetailReadyBookId(imported.bookId);
      showToast(
        isSelectedComic
          ? `《${imported.bookTitle || selectedBook.title}》已加入追漫架`
          : `《${imported.bookTitle || selectedBook.title}》已加入书架`,
        'success'
      );
    } catch (err) {
      setDetailError(
        err instanceof Error
          ? err.message
          : '加入书架失败，请稍后重试或换一部作品。'
      );
    } finally {
      setAddingToShelf(false);
    }
  };

  // 动作 2：用这本对话（图书主 CTA，始终下载/使用书城原书并锁定当前预告场景，绝不误跳去同名自建笔记或漂移场景）
  const handleStartDialogueWithBook = async (
    book: BookSourceBookItem,
    scenario?: DialogueScenarioTemplate | null,
    sourceIdOverride?: string | null
  ) => {
    const targetSourceId =
      sourceIdOverride ?? selectedBookEffectiveSourceId ?? activeSourceId;
    if (
      !targetSourceId ||
      addingToShelf ||
      startingDialogue ||
      usingPersonalNote ||
      upgradingStructure
    ) {
      return;
    }
    setStartingDialogue(true);
    setDetailError(null);
    try {
      const preferredScenario =
        scenario ??
        (selectedBook?.id === book.id ? selectedBookScenarios[0] : null) ??
        primaryScenarioByBookId.get(book.id) ??
        getScenariosForBook({
          source: 'user',
          title: book.title,
          dimension: book.dimension,
          categoryId: book.categoryId,
          userInterests,
        })[0] ??
        null;
      const res = await ensureCatalogBookReadyForDialogue(
        targetSourceId,
        book,
        { preferredScenario }
      );
      if (!res.ok) {
        const message = res.message || '准备对话材料失败，请检查书源后重试。';
        if (!selectedBook) showToast(message, 'error');
        else setDetailError(message);
        return;
      }
      setSelectedBook(null);
      setSelectedBookSourceId(null);
      setDetailReadyBookId(null);
      setUpgradeFeedback(null);
      resetBookSourceDownloadStage();
      router.navigate('/(tabs)?channel=voice' as Href);
    } catch (err) {
      if (!selectedBook) showToast('加载图书失败，请检查书源后重试。', 'error');
      else setDetailError('暂时无法打开这本书，请检查连接或重试。');
    } finally {
      setStartingDialogue(false);
    }
  };

  // 动作 3（P1-4 双入口）：显式选择使用用户同名自建笔记进行对话
  const handleUseMatchedPersonalNote = async (personalBookId: string) => {
    if (
      addingToShelf ||
      startingDialogue ||
      usingPersonalNote ||
      upgradingStructure
    ) {
      return;
    }
    const personalBook =
      bookShelf.find((b) => b.id === personalBookId) ?? null;
    if (!personalBook) {
      handleOpenBookReader(personalBookId);
      return;
    }
    setUsingPersonalNote(true);
    setDetailError(null);
    try {
      const progress = readingProgressByBook[personalBook.id] ?? null;
      const picked = pickFirstContentCardForBook(personalBook, {
        readingProgress: progress,
        preferReadingProgress: true,
      });
      await selectDialogueBookTarget({
        bookId: personalBook.id,
        bookTitle: personalBook.title,
        chapterId: picked.chapterId,
        chapterTitle:
          picked.chapterTitle ??
          personalBook.chapters[0]?.chapterTitle ??
          null,
        cardId: picked.cardId,
      });
      setSelectedBook(null);
      setDetailReadyBookId(null);
      setUpgradeFeedback(null);
      resetBookSourceDownloadStage();
      router.navigate('/(tabs)?channel=voice' as Href);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : '切换到同名笔记失败，请稍后重试。'
      );
    } finally {
      setUsingPersonalNote(false);
    }
  };

  // 动作 4：旧版 v5.0 目录结构升级（保留阅读记录并如实展示恢复清单）
  const handleUpgradeSelectedBookStructure = async () => {
    const targetSourceId = selectedBookEffectiveSourceId ?? activeSourceId;
    if (
      !selectedBook ||
      !targetSourceId ||
      addingToShelf ||
      startingDialogue ||
      usingPersonalNote ||
      upgradingStructure
    ) {
      return;
    }
    setUpgradingStructure(true);
    setUpgradeFeedback(null);
    setDetailError(null);
    try {
      const res = await upgradeImportedBookStructure({
        sourceId: targetSourceId,
        book: selectedBook,
      });
      if (res.ok) {
        const latestShelfBook = useAppStore
          .getState()
          .bookShelf.find(
            (b) => b.id === (res.bookId ?? selectedBookImportedId)
          );
        const chapterCount =
          latestShelfBook?.chapters.length ??
          selectedBookUpgradeHint?.catalogChapters ??
          selectedBook.chapterCount ??
          0;
        const summary = res.recoverySummary;
        let feedbackMessage: string;
        if (summary) {
          const header =
            chapterCount > 0 ? `已更新至 ${chapterCount} 章：` : '目录结构已更新：';
          const unmatchedPart =
            summary.unmatchedTitles.length > 0
              ? `；另有 ${summary.unmatchedTitles.length} 处旧标题（${summary.unmatchedTitles
                  .slice(0, 3)
                  .join('、')}${
                  summary.unmatchedTitles.length > 3 ? ' 等' : ''
                }）未能精确匹配，已回迁合并到正文首节`
              : '';
          feedbackMessage = `${header}书签精确恢复 ${summary.exactMatchedBookmarks} 处、回迁合并 ${summary.fallbackMergedBookmarks} 处；已读精确恢复 ${summary.exactMatchedCompleted} 处、回迁合并 ${summary.fallbackMergedCompleted} 处；保留批注 ${summary.preservedNotes} 条${unmatchedPart}。`;
        } else {
          const header =
            chapterCount > 0 ? `已更新至 ${chapterCount} 章：` : '目录结构已更新：';
          const bookmarkFallbackPart =
            typeof res.preservedBookmarks === 'number'
              ? `保留书签 ${res.preservedBookmarks} 处，`
              : '';
          feedbackMessage = `${header}${bookmarkFallbackPart}保留批注 ${res.preservedNotes} 条，原有收藏与隐私设置已保留。`;
        }
        setUpgradeFeedback({
          ok: true,
          message: feedbackMessage,
        });
      } else {
        setUpgradeFeedback({
          ok: false,
          message: res.message || '目录结构升级未完成，请稍后重试。',
        });
      }
    } catch (err) {
      setUpgradeFeedback({
        ok: false,
        message:
          err instanceof Error ? err.message : '目录结构升级失败，请稍后重试。',
      });
    } finally {
      setUpgradingStructure(false);
    }
  };

  // 动作 5（P2-3）：私有鉴权书源封面手动重试
  const handleRetryPrivateCover = async () => {
    const targetSource = selectedBookSource ?? resolvedActiveSource;
    const targetSourceId = targetSource?.id ?? null;
    if (
      !selectedBook ||
      !targetSourceId ||
      !targetSource ||
      targetSource.authType === 'none' ||
      retryingPrivateCover
    ) {
      return;
    }
    const cacheKey = `${targetSourceId}:${selectedBook.id.trim()}`;
    if (privateCoverInFlightRef.current.has(cacheKey)) {
      return;
    }
    const currentSignature = privateCoverSourceSignature;
    privateCoverInFlightRef.current.add(cacheKey);
    setRetryingPrivateCover(true);
    try {
      const uri = await resolvePrivateBookCover(targetSourceId, selectedBook, {
        forceRetry: true,
      });
      if (!uri) {
        showToast('封面暂时无法加载，已保留文字书封', 'warning');
      }
    } finally {
      if (privateCoverSignatureRef.current === currentSignature) {
        privateCoverInFlightRef.current.delete(cacheKey);
      }
      setRetryingPrivateCover(false);
    }
  };

  // 分类页点击「从一个场景开始」直接锁定对应书与场景并跳对话页
  const handleStartCategoryScenario = async (
    scenario: DialogueScenarioTemplate
  ) => {
    if (startingScenarioId || addingToShelf || startingDialogue) return;
    setStartingScenarioId(scenario.id);
    try {
      const keywords = scenario.bookTitleKeywords ?? [];

      // 1. 优先匹配当前分类或整个书源目录中的对应书籍
      const catalogPool =
        activeCategoryBooks.length > 0
          ? activeCategoryBooks
          : (activeCatalog?.books ?? []);

      let matchedCatalogBook: BookSourceBookItem | null = null;
      if (keywords.length > 0) {
        matchedCatalogBook =
          catalogPool.find(
            (b) =>
              b.parseStatus !== 'drm' &&
              keywords.some((kw) => b.title.includes(kw))
          ) ??
          activeCatalog?.books.find(
            (b) =>
              b.parseStatus !== 'drm' &&
              keywords.some((kw) => b.title.includes(kw))
          ) ??
          null;
      }
      if (!matchedCatalogBook) {
        matchedCatalogBook =
          catalogPool.find((b) => b.parseStatus !== 'drm') ??
          catalogPool[0] ??
          null;
      }

      if (matchedCatalogBook && activeSourceId) {
        const res = await ensureCatalogBookReadyForDialogue(
          activeSourceId,
          matchedCatalogBook,
          { preferredScenario: scenario }
        );
        if (res.ok) {
          router.navigate('/(tabs)?channel=voice' as Href);
          return;
        }
        showToast(
          res.message || `加载《${matchedCatalogBook.title}》失败，请重试`,
          'error'
        );
        return;
      }

      // 2. 兜底匹配书架/内置同维度书目
      const shelfFallback =
        bookShelf.find((b) =>
          keywords.some((kw) => b.title.includes(kw))
        ) ??
        bookShelf.find((b) => b.dimension === scenario.dimension) ??
        bookShelf[0] ??
        null;

      if (shelfFallback) {
        const picked = pickFirstContentCardForBook(shelfFallback, {
          readingProgress: readingProgressByBook[shelfFallback.id] ?? null,
          preferReadingProgress: true,
        });
        await selectDialogueBookTarget(
          {
            bookId: shelfFallback.id,
            bookTitle: shelfFallback.title,
            chapterId: picked.chapterId,
            chapterTitle:
              picked.chapterTitle ??
              shelfFallback.chapters[0]?.chapterTitle ??
              null,
            cardId: picked.cardId,
          },
          undefined,
          { preferredScenario: scenario }
        );
        router.navigate('/(tabs)?channel=voice' as Href);
      } else {
        showToast('暂未找到可关联书目，请先配置书源或导入书籍', 'warning');
      }
    } finally {
      setStartingScenarioId(null);
    }
  };

  const renderBookGrid = (
    rows: BookSourceBookItem[][],
    keyPrefix: string
  ) => {
    return (
      <View style={styles.coverGridStack}>
        {rows.map((row, rowIdx) => (
          <View
            key={`${keyPrefix}-row-${rowIdx}`}
            style={[
              styles.coverGridRow,
              isCompact && styles.coverGridRowCompact,
            ]}
          >
            {row.map((book) => {
              const coverUri = resolveCoverUri(book);
              const isImportedOriginal = importedCatalogIdSet.has(book.id);
              const itemIsComic =
                isComicChannel || isComicBookFormat(book.format);

              if (itemIsComic) {
                const badgeMeta = toComicBadgeMetaLike(book, activeCatalog);
                return (
                  <View key={book.id} style={styles.coverGridCell}>
                    <ComicPosterCard
                      book={book}
                      coverUri={coverUri}
                      badgeMeta={badgeMeta}
                      shelved={isImportedOriginal}
                      width={comicGridWidth}
                      onPress={() => openBookDetail(book)}
                    />
                  </View>
                );
              }

              const coverColor = resolveDimensionCoverColor(
                book.dimension,
                book.coverColor,
                book.id
              );
              const coverAccent = resolveCoverAccentForColor(coverColor);
              const catLabel =
                categoryLabelMap.get(book.categoryId) ??
                DIMENSION_META[book.dimension].label;
              const topScenario = primaryScenarioByBookId.get(book.id) ?? null;
              const webCardAttrs =
                Platform.OS === 'web'
                  ? ({
                      dataSet: { dawnBookCard: '1', cardLift: '1' },
                    } as Record<string, unknown>)
                  : {};

              return (
                <Pressable
                  key={book.id}
                  {...webCardAttrs}
                  onPress={() => openBookDetail(book)}
                  accessibilityRole="button"
                  accessibilityLabel={`查看《${book.title}》${book.author ? `，作者 ${book.author}` : ''}${topScenario ? `，可练：${topScenario.tag}` : ''}`}
                  style={({ pressed }) => [
                    styles.coverGridCell,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <View style={styles.coverTileFrame}>
                    <Dawn3DBookCover
                      width={coverWidth}
                      height={Math.round(coverWidth * 1.43)}
                      coverUri={coverUri}
                      coverColor={coverColor}
                      coverAccent={coverAccent}
                      title={book.title}
                      code={book.code}
                      angled={false}
                      showRibbon={isImportedOriginal}
                      showFloorShadow={false}
                      shelved={isImportedOriginal}
                    />
                  </View>

                  <View style={styles.coverTileMeta}>
                    <Text
                      {...DAWN_SERIF_WEB_ATTR}
                      style={[styles.coverTileTitle, { color: activePalette.ink }]}
                      numberOfLines={2}
                    >
                      {book.title}
                    </Text>
                    <Text
                      style={[
                        styles.coverTilePracticeCue,
                        { color: isObsidianTheme ? activePalette.pine : '#476B62' },
                      ]}
                      numberOfLines={1}
                    >
                      {topScenario ? topScenario.tag : book.author || catLabel}
                    </Text>
                  </View>
                </Pressable>
              );
            })}

            {row.length < gridColumns
              ? Array.from({ length: gridColumns - row.length }).map(
                  (_, fillerIdx) => (
                    <View
                      key={`${keyPrefix}-filler-${rowIdx}-${fillerIdx}`}
                      style={styles.coverGridCell}
                    />
                  )
                )
              : null}
          </View>
        ))}
      </View>
    );
  };

  const renderBookList = (
    items: readonly BookSourceBookItem[],
    keyPrefix: string
  ) => {
    return (
      <View style={styles.libraryListStack}>
        {items.map((book) => {
          const coverUri = resolveCoverUri(book);
          const isImportedOriginal = importedCatalogIdSet.has(book.id);
          const itemIsComic = isComicChannel || isComicBookFormat(book.format);
          const comicMeta = itemIsComic
            ? toComicBadgeMetaLike(book, activeCatalog)
            : null;
          const coverColor = resolveDimensionCoverColor(
            book.dimension,
            book.coverColor,
            book.id
          );
          const coverAccent = resolveCoverAccentForColor(coverColor);
          const catLabel =
            categoryLabelMap.get(book.categoryId) ??
            DIMENSION_META[book.dimension].label;
          const topScenario = !itemIsComic
            ? (primaryScenarioByBookId.get(book.id) ?? null)
            : null;

          const webListLiftAttrs =
            Platform.OS === 'web'
              ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>)
              : {};

          return (
            <Pressable
              key={`${keyPrefix}-${book.id}`}
              {...webListLiftAttrs}
              onPress={() => openBookDetail(book)}
              accessibilityRole="button"
              accessibilityLabel={`查看《${book.title}》`}
              style={({ pressed }) => [
                styles.libraryListRow,
                {
                  backgroundColor: activePalette.surfaceTranslucent,
                  borderColor: activePalette.hairline,
                },
                Platform.OS === 'web'
                  ? ({
                      boxShadow: isObsidianTheme
                        ? `0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${activePalette.specularRim}`
                        : `0 6px 18px rgba(24, 38, 32, 0.05), inset 0 1px 0 ${activePalette.specularRim}`,
                    } as unknown as ViewStyle)
                  : null,
                pressed && styles.tactilePressed,
              ]}
            >
              {itemIsComic ? (
                <ComicPosterCover
                  width={54}
                  height={81}
                  coverUri={coverUri}
                  title={book.title}
                  coverColor={coverColor}
                  readingHint={comicMeta?.readingHint}
                  shelved={isImportedOriginal}
                  borderRadius={9}
                  compact
                />
              ) : (
                <Dawn3DBookCover
                  width={52}
                  height={74}
                  coverUri={coverUri}
                  coverColor={coverColor}
                  coverAccent={coverAccent}
                  title={book.title}
                  code={book.code}
                  angled={false}
                  showRibbon={false}
                  shelved={isImportedOriginal}
                />
              )}

              <View style={styles.libraryListCopy}>
                <Text
                  {...(itemIsComic ? {} : DAWN_SERIF_WEB_ATTR)}
                  style={[styles.libraryListTitle, { color: activePalette.ink }]}
                  numberOfLines={1}
                >
                  {book.title}
                </Text>
                <Text style={[styles.libraryListAuthor, { color: activePalette.muted }]} numberOfLines={1}>
                  {book.author ? `${book.author} · ` : ''}
                  {catLabel}
                  {topScenario ? ` · 练：${topScenario.tag}` : ''}
                </Text>
                {book.description ? (
                  <Text style={[styles.libraryListDesc, { color: activePalette.subtle }]} numberOfLines={2}>
                    {book.description}
                  </Text>
                ) : null}
                <View style={styles.libraryListChipRow}>
                  {itemIsComic && comicMeta?.modeLabel ? (
                    <View
                      style={[
                        styles.libraryListChipComic,
                        isObsidianTheme && { backgroundColor: activePalette.pineSoft },
                      ]}
                    >
                      <Text
                        style={[
                          styles.libraryListChipComicText,
                          isObsidianTheme && { color: activePalette.pine },
                        ]}
                      >
                        {comicMeta.modeLabel}
                      </Text>
                    </View>
                  ) : null}
                  {itemIsComic && comicMeta?.languageLabel ? (
                    <View
                      style={[
                        styles.libraryListChipMuted,
                        { backgroundColor: activePalette.surfaceSubtle },
                      ]}
                    >
                      <Text style={[styles.libraryListChipMutedText, { color: activePalette.muted }]}>
                        {comicMeta.languageLabel}
                      </Text>
                    </View>
                  ) : null}
                  {itemIsComic && comicMeta?.statusLabel ? (
                    <View
                      style={[
                        styles.libraryListChipMuted,
                        { backgroundColor: activePalette.surfaceSubtle },
                      ]}
                    >
                      <Text style={[styles.libraryListChipMutedText, { color: activePalette.muted }]}>
                        {comicMeta.statusLabel}
                      </Text>
                    </View>
                  ) : !itemIsComic ? (
                    <View
                      style={[
                        styles.libraryListChipMuted,
                        { backgroundColor: activePalette.surfaceSubtle },
                      ]}
                    >
                      <Text style={[styles.libraryListChipMutedText, { color: activePalette.muted }]}>
                        {book.format.toUpperCase()}
                        {book.sizeBytes > 0
                          ? ` · ${formatFileSize(book.sizeBytes)}`
                          : ''}
                      </Text>
                    </View>
                  ) : null}
                  {isImportedOriginal ? (
                    <View style={[styles.libraryListChipShelved, { backgroundColor: activePalette.pineSoft }]}>
                      <Text style={[styles.libraryListChipShelvedText, { color: activePalette.pine }]}>
                        {itemIsComic ? '已追更' : '已在书架'}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <ChevronIcon size={14} color={activePalette.subtle} />
            </Pressable>
          );
        })}
      </View>
    );
  };

  const selectedBookCoverColor = selectedBook
    ? resolveDimensionCoverColor(selectedBook.dimension, selectedBook.coverColor)
    : BOOK_COVER_PALETTE[0]!.coverColor;
  const selectedBookCoverAccent = resolveCoverAccentForColor(
    selectedBookCoverColor
  );
  const selectedBookCoverUri = selectedBook
    ? resolveCoverUri(selectedBook, selectedBookEffectiveSourceId)
    : null;
  const selectedBookCanRetryPrivateCover = Boolean(
    selectedBook &&
      selectedBookSource &&
      selectedBookSource.authType !== 'none' &&
      !selectedBookCoverUri &&
      getCoverUriForCatalogBook(selectedBookSource.id, selectedBook)
  );
  const selectedBookHasPersonalConflict = Boolean(
    selectedBookStatus?.matchedPersonalBookId && !selectedBookImportedId
  );
  const showDetailStageBar =
    Boolean(selectedBook) &&
    (addingToShelf ||
      startingDialogue ||
      upgradingStructure ||
      bookSourceDownloadStage === 'downloading' ||
      bookSourceDownloadStage === 'verifying' ||
      bookSourceDownloadStage === 'ready' ||
      bookSourceDownloadStage === 'error');

  const leadCoverColor = leadBook
    ? resolveDimensionCoverColor(leadBook.dimension, leadBook.coverColor)
    : INK_GREEN;
  const leadAuraRgba = hexToRgba(leadCoverColor, 0.12);
  const surfaceDepthScale = surfaceDepthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.955],
  });
  const surfaceDepthY = surfaceDepthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 8],
  });

  const darkSourceControls = isComicChannel;
  const sourceNoun = isDramaChannel ? '剧源' : isVideoChannel ? '片源' : isComicChannel ? '漫源' : '书源';
  const currentSource = isStreamVideoChannel ? resolvedActiveVideoSource : resolvedActiveSource;
  const showVideoTools = isVideoChannel && Boolean(resolvedActiveVideoSource);
  const compactVideoTools = showVideoTools && compactVideo;
  const videoSearchLabel = isDramaChannel ? '搜索短剧' : videoBrowseMode === 'live' ? '搜索频道' : '搜索影视';
  const currentSourceIsAdult = isStreamVideoChannel
    ? resolvedActiveVideoSource?.adult
    : currentSource && isAdultCuratedSource(currentSource);
  const sourceDisplayName = compactVideoTools && videoBrowseMode === 'live'
    ? currentSource?.name.replace(/^IPTV-org\s+(?=\S)/i, '')
    : currentSource?.name;
  const sourceQualityLabel = isStreamVideoChannel && resolvedActiveVideoSource?.videoQuality
    ? resolvedActiveVideoSource.videoQuality === 'premium' ? '优质' : '高清'
    : undefined;
  const showSourceQuality = sourceQualityLabel && width >= 350 && !(currentSourceIsAdult && isCompact);
  const canRevealMoreVideos = renderedLibraryCount < filteredVideoItems.length;
  const canRevealMoreComics = renderedLibraryCount < activeVisibleTotalCount;
  const comicPageLoadError = !canRevealMoreComics ? activeCatalogStatus?.error : null;
  const comicLoadMoreLabel = comicPageLoadError ? '重试加载漫画' : '加载更多漫画';
  const storeGlassCardShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isObsidianTheme
            ? `0 10px 26px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${activePalette.specularRim}`
            : `0 6px 18px rgba(24, 38, 32, 0.055), inset 0 1px 0 ${activePalette.specularRim}`,
        } as unknown as ViewStyle)
      : null;
  const storeGlassPillShadow =
    Platform.OS === 'web'
      ? ({
          boxShadow: isObsidianTheme
            ? `0 6px 18px rgba(0, 0, 0, 0.32), inset 0 1px 0 ${activePalette.specularRim}`
            : `0 2px 8px rgba(24, 38, 32, 0.045), inset 0 1px 0 ${activePalette.specularRim}`,
        } as unknown as ViewStyle)
      : null;
  const solidAccentText = isObsidianTheme ? '#081611' : '#FFFFFF';
  const webCardLiftAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { cardLift: '1' } } as Record<string, unknown>)
      : {};
  const webLiquidPillAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { liquidPill: '1' } } as Record<string, unknown>)
      : {};
  const channelActiveThumbStyle: ViewStyle = isObsidianTheme
    ? activeChannel === 'book'
      ? {
          backgroundColor: activePalette.pine,
          ...(Platform.OS === 'web'
            ? ({ boxShadow: '0 4px 16px rgba(76, 224, 168, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.42)' } as unknown as ViewStyle)
            : {}),
        }
      : {
          backgroundColor: 'rgba(255, 255, 255, 0.16)',
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: 'rgba(255, 255, 255, 0.28)',
          ...(Platform.OS === 'web'
            ? ({ boxShadow: '0 4px 16px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.26)' } as unknown as ViewStyle)
            : {}),
        }
    : activeChannel === 'book'
      ? styles.channelSegmentBtnBookActive
      : styles.channelSegmentBtnComicActive;
  const bookActiveTextColor = isObsidianTheme ? '#081611' : '#FFFFFF';
  const mediaActiveTextColor = '#FFFFFF';
  const searchHighlightStyle: TextStyle = isObsidianTheme
    ? {
        backgroundColor: 'rgba(255, 138, 76, 0.24)',
        color: '#FFB88C',
        borderRadius: 4,
      }
    : styles.searchHighlight;

  const comicDirectoryMoreAction = isComicChannel && (canRevealMoreComics || activeRemoteNextPageUrl) ? (
    <>
      {comicPageLoadError ? <Text style={[styles.stateSub, { color: activePalette.muted }]} accessibilityRole="alert">{comicPageLoadError}</Text> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={comicLoadMoreLabel}
        disabled={!canRevealMoreComics && bookSourceLoadingMore}
        onPress={() => {
          if (canRevealMoreComics) {
            setRenderedLibraryCount((prev) => Math.min(activeVisibleTotalCount, prev + STORE_RENDER_BATCH_SIZE));
          } else {
            void handleLoadMoreRemoteBooks();
          }
        }}
        style={({ pressed }) => [
          styles.loadMoreBtn,
          {
            backgroundColor: activePalette.pineSoft,
            borderColor: activePalette.pineBorder,
          },
          storeGlassPillShadow,
          pressed && styles.tactilePressed,
        ]}
      >
        <View style={styles.loadMoreRemoteInner}>
          {bookSourceLoadingMore && !canRevealMoreComics ? <ActivityIndicator size="small" color={activePalette.pine} /> : null}
          <Text style={[styles.loadMoreRemoteText, { color: activePalette.pine }]}>
            {bookSourceLoadingMore && !canRevealMoreComics ? '正在加载漫画…' : comicLoadMoreLabel}
          </Text>
        </View>
      </Pressable>
    </>
  ) : null;

  return (
    <View style={[styles.root, { backgroundColor: activePalette.canvas }]}>
      {/* 2A1 随主推书变幻的朝霞氛围光晕 / 暗夜琉璃氛围层 */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web'
            ? ({
                backgroundImage: isObsidianTheme
                  ? 'radial-gradient(ellipse 84% 42% at 50% 6%, rgba(76,224,168,0.13) 0%, transparent 66%), radial-gradient(ellipse 76% 44% at 86% 18%, rgba(255,138,76,0.10) 0%, transparent 68%)'
                  : `radial-gradient(ellipse 88% 44% at 50% 48%, rgba(255,176,120,0.12) 0%, transparent 68%), radial-gradient(ellipse 94% 50% at 10% 4%, ${leadAuraRgba} 0%, transparent 66%)`,
                transition: 'background-image 0.7s ease',
              } as unknown as ViewStyle)
            : null,
        ]}
      />
      {Platform.OS === 'web' ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: 0.22,
              backgroundImage:
                'radial-gradient(rgba(25,40,34,0.07) 0.55px, transparent 0.55px)',
              backgroundSize: '16px 16px',
            } as unknown as ViewStyle,
          ]}
        />
      ) : null}

      <Animated.View
        style={[
          styles.surfaceDepthWrap,
          {
            transform: [
              { scale: surfaceDepthScale },
              { translateY: surfaceDepthY },
            ],
          },
          isAnySheetOpen && styles.surfaceDepthWrapOpen,
        ]}
      >
        <ScreenShell
          scrollable={false}
          safeEdges={isWide ? ['left', 'right'] : ['top', 'left', 'right']}
          style={styles.shellBg}
          contentContainerStyle={styles.shellNonScrollContent}
        >
          <ScrollView
            ref={mainScrollRef}
            style={styles.mainScrollFlex}
            contentContainerStyle={styles.shellContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onScroll={handleStoreScroll}
            scrollEventThrottle={180}
          >
          {/* 1. Store 2.0 四频道顶部栏：「图书」｜「漫画」｜「影视」｜「短剧」分段切换 + 数量胶囊 + 管理源/历史/搜索 */}
          <View style={[styles.topBar, isWide && styles.topBarWide, isNarrowTopBar && styles.topBarCompact]}>
            <View style={styles.topBarTitleGroup}>
              <ScrollView
                horizontal
                scrollEnabled={isNarrowTopBar}
                showsHorizontalScrollIndicator={false}
                bounces={false}
                style={styles.channelSegmentScroll}
                contentContainerStyle={styles.channelSegmentScrollContent}
              >
              <View
                style={[
                  styles.channelSegmentTrack,
                  {
                    backgroundColor: isObsidianTheme
                      ? 'rgba(255, 255, 255, 0.06)'
                      : 'rgba(25, 40, 34, 0.065)',
                    borderColor: isObsidianTheme
                      ? activePalette.hairlineStrong
                      : activePalette.hairline,
                  },
                  Platform.OS === 'web' && isObsidianTheme
                    ? ({ boxShadow: `inset 0 1px 0 ${activePalette.specularRim}` } as unknown as ViewStyle)
                    : null,
                ]}
                accessibilityRole="tablist"
              >
                {hasChannelThumbRect ? (
                  Platform.OS === 'web' ? (
                    <View
                      pointerEvents="none"
                      testID="store-channel-sliding-thumb"
                      style={[
                        styles.channelSegmentThumb,
                        channelActiveThumbStyle,
                        {
                          width: activeChannelTabRect!.width,
                          transform: [{ translateX: activeChannelTabRect!.x }],
                        },
                        channelThumbAnimate && !reduceMotion
                          ? ({
                              transition:
                                'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), width 280ms cubic-bezier(0.22, 1, 0.36, 1), background-color 240ms ease, box-shadow 240ms ease',
                              willChange: 'transform, width',
                            } as unknown as ViewStyle)
                          : null,
                      ]}
                    />
                  ) : (
                    <Animated.View
                      pointerEvents="none"
                      testID="store-channel-sliding-thumb"
                      style={[
                        styles.channelSegmentThumb,
                        channelActiveThumbStyle,
                        {
                          width: channelThumbWidth,
                          transform: [{ translateX: channelThumbX }],
                        },
                      ]}
                    />
                  )
                ) : null}

                <Pressable
                  ref={(node) => {
                    channelTabNodeRefs.current.book = node;
                  }}
                  onLayout={(ev) => handleChannelTabLayout('book', ev)}
                  onPress={() => handleSwitchChannel('book')}
                  hitSlop={resolveTouchHitSlop(isNarrowTopBar ? 34 : 38)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeChannel === 'book' }}
                  accessibilityLabel="切换到图书频道"
                  style={({ pressed }) => [
                    styles.channelSegmentBtn,
                    isNarrowTopBar && styles.channelSegmentBtnCompact,
                    !hasChannelThumbRect &&
                      activeChannel === 'book' &&
                      channelActiveThumbStyle,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={1.15}
                    numberOfLines={1}
                    style={[
                      styles.channelSegmentText,
                      isNarrowTopBar && styles.channelSegmentTextCompact,
                      {
                        color:
                          activeChannel === 'book'
                            ? bookActiveTextColor
                            : activePalette.muted,
                      },
                      activeChannel === 'book' && styles.channelSegmentTextActiveWeight,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    图书
                  </Text>
                  {!isCompactTopBar && bookChannelSources.length > 0 ? (
                    <View
                      style={[
                        styles.channelCountBadge,
                        {
                          backgroundColor:
                            activeChannel === 'book'
                              ? isObsidianTheme
                                ? 'rgba(8, 22, 17, 0.18)'
                                : 'rgba(255, 255, 255, 0.22)'
                              : isObsidianTheme
                                ? 'rgba(255, 255, 255, 0.10)'
                                : 'rgba(25, 40, 34, 0.08)',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.channelCountBadgeText,
                          {
                            color:
                              activeChannel === 'book'
                                ? bookActiveTextColor
                                : activePalette.muted,
                          },
                        ]}
                      >
                        {bookChannelSources.length}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>

                <Pressable
                  ref={(node) => {
                    channelTabNodeRefs.current.comic = node;
                  }}
                  onLayout={(ev) => handleChannelTabLayout('comic', ev)}
                  onPress={() => handleSwitchChannel('comic')}
                  hitSlop={resolveTouchHitSlop(isNarrowTopBar ? 34 : 38)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isComicChannel }}
                  accessibilityLabel="切换到漫画频道"
                  style={({ pressed }) => [
                    styles.channelSegmentBtn,
                    isNarrowTopBar && styles.channelSegmentBtnCompact,
                    !hasChannelThumbRect &&
                      isComicChannel &&
                      channelActiveThumbStyle,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={1.15}
                    numberOfLines={1}
                    style={[
                      styles.channelSegmentText,
                      isNarrowTopBar && styles.channelSegmentTextCompact,
                      {
                        color: isComicChannel
                          ? mediaActiveTextColor
                          : activePalette.muted,
                      },
                      isComicChannel && styles.channelSegmentTextActiveWeight,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    漫画
                  </Text>
                </Pressable>

                <Pressable
                  ref={(node) => {
                    channelTabNodeRefs.current.video = node;
                  }}
                  onLayout={(ev) => handleChannelTabLayout('video', ev)}
                  onPress={() => handleSwitchChannel('video')}
                  hitSlop={resolveTouchHitSlop(isNarrowTopBar ? 34 : 38)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isVideoChannel }}
                  accessibilityLabel="切换到影视频道"
                  style={({ pressed }) => [
                    styles.channelSegmentBtn,
                    isNarrowTopBar && styles.channelSegmentBtnCompact,
                    !hasChannelThumbRect &&
                      isVideoChannel &&
                      channelActiveThumbStyle,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={1.15}
                    numberOfLines={1}
                    style={[
                      styles.channelSegmentText,
                      isNarrowTopBar && styles.channelSegmentTextCompact,
                      {
                        color: isVideoChannel
                          ? mediaActiveTextColor
                          : activePalette.muted,
                      },
                      isVideoChannel && styles.channelSegmentTextActiveWeight,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    影视
                  </Text>
                  {!isCompactTopBar && videoChannelSources.length > 0 ? (
                    <View
                      style={[
                        styles.channelCountBadge,
                        {
                          backgroundColor: isVideoChannel
                            ? 'rgba(255, 255, 255, 0.22)'
                            : isObsidianTheme
                              ? 'rgba(255, 255, 255, 0.10)'
                              : 'rgba(25, 40, 34, 0.08)',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.channelCountBadgeText,
                          {
                            color: isVideoChannel
                              ? mediaActiveTextColor
                              : activePalette.muted,
                          },
                        ]}
                      >
                        {videoChannelSources.length}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>

                <Pressable
                  ref={(node) => {
                    channelTabNodeRefs.current.drama = node;
                  }}
                  onLayout={(ev) => handleChannelTabLayout('drama', ev)}
                  onPress={() => handleSwitchChannel('drama')}
                  hitSlop={resolveTouchHitSlop(isNarrowTopBar ? 34 : 38)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isDramaChannel }}
                  accessibilityLabel="切换到短剧频道"
                  style={({ pressed }) => [
                    styles.channelSegmentBtn,
                    isNarrowTopBar && styles.channelSegmentBtnCompact,
                    !hasChannelThumbRect &&
                      isDramaChannel &&
                      channelActiveThumbStyle,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={1.15}
                    numberOfLines={1}
                    style={[
                      styles.channelSegmentText,
                      isNarrowTopBar && styles.channelSegmentTextCompact,
                      {
                        color: isDramaChannel
                          ? mediaActiveTextColor
                          : activePalette.muted,
                      },
                      isDramaChannel && styles.channelSegmentTextActiveWeight,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    短剧
                  </Text>
                  {!isCompactTopBar && dramaChannelSources.length > 0 ? (
                    <View
                      style={[
                        styles.channelCountBadge,
                        {
                          backgroundColor: isDramaChannel
                            ? 'rgba(255, 255, 255, 0.22)'
                            : isObsidianTheme
                              ? 'rgba(255, 255, 255, 0.10)'
                              : 'rgba(25, 40, 34, 0.08)',
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.channelCountBadgeText,
                          {
                            color: isDramaChannel
                              ? mediaActiveTextColor
                              : activePalette.muted,
                          },
                        ]}
                      >
                        {dramaChannelSources.length}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              </View>
              </ScrollView>

              {!isCompact && !isComicChannel && !isStreamVideoChannel && activeCatalog ? (
                <View style={[styles.bookCountPill, { backgroundColor: activePalette.pineSoft }]}>
                  <Text style={[styles.bookCountPillText, { color: activePalette.pine }]}>
                    {activeCatalog.totalResults && activeCatalog.totalResults > activeCatalog.books.length
                      ? `${activeCatalog.books.length}/${activeCatalog.totalResults.toLocaleString('zh-CN')}本`
                      : activeCatalog.nextPageUrl || activeCatalog.categories.some((cat) => Boolean(cat.nextPageUrl))
                        ? `${activeCatalog.books.length}+ 本`
                        : `${activeCatalog.books.length} 本`}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={[styles.topBarRightActions, isNarrowTopBar && styles.topBarRightActionsNarrow]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  isDramaChannel
                    ? '管理剧源'
                    : isVideoChannel
                      ? '管理片源'
                      : isComicChannel
                        ? '管理漫源'
                        : '管理书源'
                }
                hitSlop={resolveTouchHitSlop(isNarrowTopBar ? 36 : 40)}
                {...webLiquidPillAttr}
                style={({ pressed }) => [
                  styles.topBackFeaturedBtn,
                  isNarrowTopBar && styles.topBackFeaturedBtnCompact,
                  {
                    backgroundColor: activePalette.surfaceTranslucent,
                    borderColor: isObsidianTheme ? activePalette.hairlineStrong : activePalette.hairline,
                  },
                  storeGlassPillShadow,
                  pressed && styles.tactilePressed,
                ]}
                onPress={() =>
                  router.push(
                    (isDramaChannel
                      ? '/settings?section=books&sourceTab=drama'
                      : isVideoChannel
                        ? '/settings?section=books&sourceTab=video'
                        : isComicChannel
                          ? '/settings?section=books&sourceTab=comic'
                          : '/settings?section=books') as Href
                  )
                }
              >
                <Text
                  maxFontSizeMultiplier={1.15}
                  numberOfLines={1}
                  style={[
                    styles.topBackFeaturedText,
                    isNarrowTopBar && styles.topBackFeaturedTextCompact,
                    { color: activePalette.pine },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  {isCompactTopBar
                    ? '管理'
                    : isDramaChannel
                      ? '管理剧源'
                      : isVideoChannel
                        ? '管理片源'
                        : isComicChannel
                          ? '管理漫源'
                          : '管理书源'}
                </Text>
              </Pressable>

              <Pressable
                testID="store-history-btn"
                onPress={() => openHistorySheet(activeChannel)}
                accessibilityRole="button"
                accessibilityLabel="阅读与观看历史"
                hitSlop={resolveTouchHitSlop(isNarrowTopBar ? 36 : 40)}
                {...webLiquidPillAttr}
                style={({ pressed }) => [
                  styles.searchCircleBtn,
                  isNarrowTopBar && styles.searchCircleBtnCompact,
                  styles.historyCircleBtn,
                  {
                    backgroundColor: activePalette.surfaceTranslucent,
                    borderColor: isObsidianTheme ? activePalette.hairlineStrong : activePalette.hairline,
                  },
                  storeGlassPillShadow,
                  pressed && styles.tactilePressed,
                ]}
              >
                <ClockIcon size={isNarrowTopBar ? 15 : 16} color={activePalette.ink} strokeWidth={2} />
                {unifiedHistoryItems.length > 0 ? (
                  <View
                    style={[
                      styles.historyActiveDot,
                      isNarrowTopBar && styles.historyActiveDotCompact,
                      {
                        backgroundColor: activePalette.warm,
                        borderColor: activePalette.surface,
                      },
                    ]}
                  />
                ) : null}
              </Pressable>

              {(isStreamVideoChannel ? Boolean(resolvedActiveVideoSource) : Boolean(activeCatalog) || activeChannelSources.length > 0) ? (
                <Pressable
                  onPress={() => {
                    const totalSources = isStreamVideoChannel
                      ? activeStreamChannelSources.length
                      : activeChannelSources.length;
                    setSearchScope(totalSources > 1 ? 'all' : 'current');
                    setSearchOpen(true);
                  }}
                  hitSlop={resolveTouchHitSlop(isNarrowTopBar ? 36 : 40)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isStreamVideoChannel ? videoSearchLabel : isComicChannel ? '搜索漫画' : '搜索书城'
                  }
                  {...webLiquidPillAttr}
                  style={({ pressed }) => [
                    styles.searchCircleBtn,
                    isNarrowTopBar && styles.searchCircleBtnCompact,
                    {
                      backgroundColor: activePalette.surfaceTranslucent,
                      borderColor: isObsidianTheme ? activePalette.hairlineStrong : activePalette.hairline,
                    },
                    storeGlassPillShadow,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <SearchIcon size={isNarrowTopBar ? 15 : 16} color={activePalette.ink} />
                </Pressable>
              ) : null}
            </View>
          </View>

          <View style={[styles.sourceControls, width > 0 && width < 600 && styles.sourceControlsCompact, compactVideoTools && isCompact && styles.videoToolsNarrow]}>
            {showVideoTools ? (
              <VideoBrowseModes mode={videoBrowseMode} onMode={handleChangeVideoMode} compact={compactVideo} />
            ) : null}
            {currentSource ? (
              <Pressable
                onPress={() => setSourceMarketMode('switch')}
                hitSlop={resolveTouchHitSlop(42)}
                accessibilityRole="button"
                accessibilityLabel={`切换${sourceNoun}，当前${currentSource.name}${currentSourceIsAdult ? '，18+' : ''}`}
                accessibilityHint={sourceQualityLabel}
                accessibilityState={{ expanded: sourceMarketMode === 'switch' }}
                {...webLiquidPillAttr}
                style={({ pressed }) => [
                  styles.currentSourceButton,
                  showVideoTools && styles.videoSourceButton,
                  compactVideoTools && styles.videoSourceButtonCompact,
                  isObsidianTheme
                    ? {
                        backgroundColor: activePalette.surfaceTranslucent,
                        borderColor: activePalette.pineBorder,
                      }
                    : darkSourceControls
                      ? styles.currentSourceButtonDark
                      : undefined,
                  isObsidianTheme ? storeGlassPillShadow : null,
                  pressed && styles.tactilePressed,
                ]}
              >
                <View style={styles.currentSourceCopy}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.currentSourceName,
                      isObsidianTheme
                        ? { color: activePalette.ink }
                        : darkSourceControls
                          ? styles.currentSourceNameDark
                          : undefined,
                    ]}
                  >
                    {isBookAllSourcesActive
                      ? `全站书源 (${aggregatedBookView.loadedSourceCount || activeChannelSources.length}/${activeChannelSources.length})`
                      : sourceDisplayName}
                  </Text>
                </View>
                {currentSourceIsAdult && !isBookAllSourcesActive ? (
                  <Text
                    style={[
                      styles.currentSourceMark,
                      isObsidianTheme
                        ? { color: activePalette.warm }
                        : darkSourceControls
                          ? styles.currentSourceMarkDark
                          : undefined,
                    ]}
                  >
                    18+
                  </Text>
                ) : null}
                {showSourceQuality && !isBookAllSourcesActive ? (
                  <Text
                    style={[
                      styles.currentSourceMark,
                      { color: isObsidianTheme ? activePalette.pine : INK_GREEN },
                    ]}
                  >
                    {sourceQualityLabel}
                  </Text>
                ) : null}
                <View style={styles.currentSourceChevron}>
                  <ChevronIcon
                    size={14}
                    color={
                      isObsidianTheme
                        ? activePalette.pine
                        : darkSourceControls
                          ? '#E6EFEC'
                          : INK_GREEN
                    }
                  />
                </View>
              </Pressable>
            ) : null}
            {!isComicChannel && !isStreamVideoChannel && activeChannelSources.length > 1 ? (
              <Pressable
                onPress={() => {
                  const next = !bookBrowseAllSources;
                  setBookBrowseAllSources(next);
                  saveStoreSourceSelectionPrefs({ bookBrowseAllSources: next });
                  setActiveTabId(FEATURED_TAB_ID);
                  setRenderedLibraryCount(STORE_RENDER_BATCH_SIZE);
                }}
                hitSlop={resolveTouchHitSlop(40)}
                accessibilityRole="button"
                accessibilityState={{ selected: isBookAllSourcesActive }}
                accessibilityLabel={isBookAllSourcesActive ? '切换到单源浏览' : '切换到全站聚合浏览'}
                {...webLiquidPillAttr}
                style={({ pressed }) => [
                  styles.discoverSourcePill,
                  styles.discoverSourceControl,
                  {
                    backgroundColor: isBookAllSourcesActive
                      ? activePalette.pine
                      : activePalette.pineSoft,
                    borderColor: isBookAllSourcesActive
                      ? activePalette.pine
                      : activePalette.pineBorder,
                  },
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text
                  style={[
                    styles.discoverSourcePillText,
                    { color: isBookAllSourcesActive ? solidAccentText : activePalette.pine },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  {isBookAllSourcesActive ? '全站中' : '看全站'}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => setSourceMarketMode('discover')}
              hitSlop={resolveTouchHitSlop(40)}
              accessibilityRole="button"
              accessibilityLabel={
                isDramaChannel
                  ? '发现更多短剧源'
                  : isVideoChannel
                    ? '发现更多影视片源'
                    : isComicChannel
                      ? '发现更多漫画源'
                      : '发现更多书源'
              }
              {...webLiquidPillAttr}
              style={({ pressed }) => [
                styles.discoverSourcePill,
                styles.discoverSourceControl,
                showVideoTools && styles.videoToolButton,
                compactVideoTools && styles.videoIconButton,
                isObsidianTheme
                  ? {
                      backgroundColor: activePalette.pineSoft,
                      borderColor: activePalette.pineBorder,
                    }
                  : darkSourceControls
                    ? styles.discoverSourcePillComic
                    : undefined,
                pressed && styles.tactilePressed,
              ]}
            >
              <PlusIcon
                size={compactVideoTools ? 18 : 13}
                color={
                  isObsidianTheme
                    ? activePalette.pine
                    : darkSourceControls
                      ? COMIC_SLATE
                      : INK_GREEN
                }
                strokeWidth={2.3}
              />
              {!compactVideoTools ? (
                <Text
                  style={[
                    styles.discoverSourcePillText,
                    isObsidianTheme
                      ? { color: activePalette.pine }
                      : darkSourceControls
                        ? styles.discoverSourcePillTextComic
                        : undefined,
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  发现{sourceNoun}
                </Text>
              ) : null}
            </Pressable>
          </View>

          {/* 1B. 方案 C：频道内「最近在读 / 最近在追 / 最近在看」横滑续看带 + 「全部历史 >」 */}
          {activeChannelHistoryItems.length > 0 ? (
            <StoreRecentHistoryStrip
              channel={activeChannel}
              items={activeChannelHistoryItems}
              busyItemId={resumingHistoryItemId}
              onResumeItem={(item) => void handleResumeHistoryItem(item)}
              onChatBook={
                activeChannel === 'book'
                  ? (item) => void handleChatHistoryBook(item)
                  : undefined
              }
              onOpenAllHistory={() => openHistorySheet('all')}
            />
          ) : null}

          {/* 1B-Fallback. 图书频道在正在通话或仅保留语音对话记录时展示丝绒续聊带 */}
          {activeChannel === 'book' &&
          lastResumeInfo &&
          (Boolean(activeVoiceSessionId) || activeChannelHistoryItems.length === 0) ? (
            <View
              {...webCardLiftAttr}
              style={[
                styles.resumeStripCard,
                {
                  backgroundColor: activePalette.surfaceTranslucent,
                  borderColor: activePalette.hairline,
                },
                storeGlassCardShadow,
              ]}
            >
              <View style={styles.resumeMainRow}>
                <Dawn3DBookCover
                  width={26}
                  height={36}
                  coverUri={lastResumeInfo.book.coverUri ?? null}
                  coverColor={resolveDimensionCoverColor(
                    lastResumeInfo.book.dimension,
                    lastResumeInfo.book.coverColor
                  )}
                  coverAccent={
                    lastResumeInfo.book.coverAccent ||
                    resolveCoverAccentForColor(
                      resolveDimensionCoverColor(
                        lastResumeInfo.book.dimension,
                        lastResumeInfo.book.coverColor
                      )
                    )
                  }
                  title={lastResumeInfo.book.title}
                  angled={false}
                  showRibbon={false}
                />

                <View style={styles.resumeCopyCol}>
                  <View style={styles.resumeKickerRow}>
                    <View
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { dawnDotBreath: '1' } } as Record<string, unknown>)
                        : {})}
                      style={[styles.resumeBreathDot, { backgroundColor: activePalette.warm }]}
                    />
                    <Text style={[styles.resumeKickerText, { color: activePalette.pine }]} numberOfLines={1}>
                      {lastResumeInfo.origin === 'active' ? '正在通话' : lastResumeInfo.origin === 'reading' ? '上次读到' : '上次聊到'} ·{' '}
                      {lastResumeInfo.chapterTitle.trim() ===
                      lastResumeInfo.book.title.trim()
                        ? '第 1 章'
                        : lastResumeInfo.chapterTitle}
                    </Text>
                  </View>
                  <Text
                    {...DAWN_SERIF_WEB_ATTR}
                    style={[styles.resumeBookTitle, { color: activePalette.ink }]}
                    numberOfLines={1}
                  >
                    《{lastResumeInfo.book.title}》
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={() => void handleContinueLastChat()}
                disabled={resumingLastChat}
                hitSlop={resolveTouchHitSlop(34)}
                accessibilityRole="button"
                accessibilityLabel={`${lastResumeInfo.origin === 'active' ? '回到通话' : lastResumeInfo.origin === 'reading' ? '聊这节' : '继续聊'}《${lastResumeInfo.book.title}》`}
                style={({ pressed }) => [
                  styles.resumePrimaryBtn,
                  { backgroundColor: activePalette.pine },
                  pressed && styles.tactilePressed,
                ]}
              >
                {resumingLastChat ? (
                  <ActivityIndicator size="small" color={solidAccentText} />
                ) : (
                  <View style={styles.resumePrimaryBtnInner}>
                    <Text
                      style={[styles.resumePrimaryBtnText, { color: solidAccentText }, WEB_NOWRAP_STYLE]}
                    >
                      {lastResumeInfo.origin === 'active' ? '回通话' : lastResumeInfo.origin === 'reading' ? '聊这节' : '继续聊'}
                    </Text>
                    <ChevronIcon size={12} color={solidAccentText} />
                  </View>
                )}
              </Pressable>
            </View>
          ) : null}

          {/* 图书与漫画分类：单行横滑 + 固定「全部 ∨」展开面板 */}
          {!isStreamVideoChannel && activeCatalog && categories.length > (showComicDirectory ? 1 : 0) ? (
            <View style={[styles.categorySectionWrap, width > 0 && width < 600 && styles.categorySectionWrapCompact]}>
              <View style={styles.categoryBarRow}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.categoryScrollContent}
                  style={[
                    styles.categoryScroll,
                    Platform.OS === 'web'
                      ? ({
                          maskImage:
                            'linear-gradient(90deg, #000 0%, #000 90%, transparent 100%)',
                          WebkitMaskImage:
                            'linear-gradient(90deg, #000 0%, #000 90%, transparent 100%)',
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                >
                  <Pressable
                    onPress={() => {
                      setActiveTabId(FEATURED_TAB_ID);
                      setCategoryPanelExpanded(false);
                    }}
                    hitSlop={resolveTouchHitSlop(36)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: activeTabId === FEATURED_TAB_ID }}
                    style={({ pressed }) => [
                      styles.categoryPill,
                      {
                        backgroundColor:
                          activeTabId === FEATURED_TAB_ID
                            ? isObsidianTheme
                              ? activePalette.pine
                              : isComicChannel
                                ? COMIC_SLATE
                                : INK_GREEN
                            : activePalette.surfaceTranslucent,
                        borderColor:
                          activeTabId === FEATURED_TAB_ID
                            ? isObsidianTheme
                              ? activePalette.pine
                              : isComicChannel
                                ? COMIC_SLATE
                                : INK_GREEN
                            : activePalette.hairline,
                      },
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.categoryPillText,
                        {
                          color:
                            activeTabId === FEATURED_TAB_ID
                              ? solidAccentText
                              : activePalette.muted,
                        },
                        activeTabId === FEATURED_TAB_ID && { fontWeight: '700' },
                        WEB_NOWRAP_STYLE,
                      ]}
                    >
                      {showComicDirectory ? '全部' : isComicChannel ? '追漫精选' : '精选'}
                    </Text>
                  </Pressable>

                  {categories.map((cat) => {
                    const active = activeTabId === cat.id;
                    const activePillBg = isObsidianTheme
                      ? activePalette.pine
                      : isComicChannel
                        ? COMIC_SLATE
                        : INK_GREEN;
                    return (
                      <Pressable
                        key={cat.id}
                        onPress={() => {
                          setActiveTabId(cat.id);
                          setCategoryPanelExpanded(false);
                        }}
                        hitSlop={resolveTouchHitSlop(36)}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: active }}
                        style={({ pressed }) => [
                          styles.categoryPill,
                          {
                            backgroundColor: active
                              ? activePillBg
                              : activePalette.surfaceTranslucent,
                            borderColor: active ? activePillBg : activePalette.hairline,
                          },
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.categoryPillText,
                            { color: active ? solidAccentText : activePalette.muted },
                            active && { fontWeight: '700' },
                            WEB_NOWRAP_STYLE,
                          ]}
                        >
                          {cat.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>

                {categories.length >= (isCompact ? 3 : 4) ? (
                  <Pressable
                    onPress={() => setCategoryPanelExpanded((prev) => !prev)}
                    hitSlop={resolveTouchHitSlop(36)}
                    accessibilityRole="button"
                    accessibilityLabel={categoryPanelExpanded ? '收起全部分类' : '展开全部分类'}
                    accessibilityState={{ expanded: categoryPanelExpanded }}
                    style={({ pressed }) => [
                      styles.categoryExpandBtn,
                      Platform.OS === 'web'
                        ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
                        : null,
                      {
                        backgroundColor: categoryPanelExpanded
                          ? isObsidianTheme
                            ? activePalette.pine
                            : isComicChannel
                              ? COMIC_SLATE
                              : INK_GREEN
                          : activePalette.surfaceTranslucent,
                        borderColor: categoryPanelExpanded
                          ? isObsidianTheme
                            ? activePalette.pine
                            : isComicChannel
                              ? COMIC_SLATE
                              : INK_GREEN
                          : activePalette.pineBorder,
                      },
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.categoryExpandBtnText,
                        { color: categoryPanelExpanded ? solidAccentText : activePalette.pine },
                        WEB_NOWRAP_STYLE,
                      ]}
                    >
                      {categoryPanelExpanded ? '收起 ▴' : '全览 ▾'}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {categoryPanelExpanded ? (
                <ScrollView
                  nestedScrollEnabled
                  showsVerticalScrollIndicator={false}
                  style={[
                    styles.categoryGridPanelScroll,
                    {
                      backgroundColor: activePalette.surfaceElevated,
                      borderColor: activePalette.hairlineStrong,
                    },
                    storeGlassCardShadow,
                  ]}
                  contentContainerStyle={styles.categoryGridPanel}
                >
                  <Pressable
                    onPress={() => {
                      setActiveTabId(FEATURED_TAB_ID);
                      setCategoryPanelExpanded(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: activeTabId === FEATURED_TAB_ID }}
                    style={({ pressed }) => [
                      styles.categoryGridChip,
                      width > 0 && width < 600
                        ? styles.categoryGridChipMobile
                        : styles.categoryGridChipWide,
                      Platform.OS === 'web'
                        ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
                        : null,
                      {
                        backgroundColor:
                          activeTabId === FEATURED_TAB_ID
                            ? isObsidianTheme
                              ? activePalette.pine
                              : isComicChannel
                                ? COMIC_SLATE
                                : INK_GREEN
                            : isObsidianTheme
                              ? 'rgba(255, 255, 255, 0.06)'
                              : '#F4F1EA',
                        borderColor:
                          activeTabId === FEATURED_TAB_ID
                            ? isObsidianTheme
                              ? activePalette.pine
                              : isComicChannel
                                ? COMIC_SLATE
                                : INK_GREEN
                            : activePalette.hairline,
                      },
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.categoryGridChipText,
                        {
                          color:
                            activeTabId === FEATURED_TAB_ID
                              ? solidAccentText
                              : activePalette.ink,
                        },
                      ]}
                    >
                      {showComicDirectory ? '全部' : isComicChannel ? '追漫精选' : '精选'}
                    </Text>
                    <Text
                      style={[
                        styles.categoryGridChipCount,
                        {
                          color:
                            activeTabId === FEATURED_TAB_ID
                              ? isObsidianTheme
                                ? 'rgba(8, 22, 17, 0.78)'
                                : 'rgba(255, 255, 255, 0.85)'
                              : activePalette.subtle,
                        },
                      ]}
                    >
                      {activeCatalog.books.length}
                    </Text>
                  </Pressable>

                  {categories.map((cat) => {
                    const active = activeTabId === cat.id;
                    const count = categoryBookCountMap.get(cat.id) ?? 0;
                    const activeChipBg = isObsidianTheme
                      ? activePalette.pine
                      : isComicChannel
                        ? COMIC_SLATE
                        : INK_GREEN;
                    return (
                      <Pressable
                        key={cat.id}
                        onPress={() => {
                          setActiveTabId(cat.id);
                          setCategoryPanelExpanded(false);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={({ pressed }) => [
                          styles.categoryGridChip,
                          width > 0 && width < 600
                            ? styles.categoryGridChipMobile
                            : styles.categoryGridChipWide,
                          Platform.OS === 'web'
                            ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
                            : null,
                          {
                            backgroundColor: active
                              ? activeChipBg
                              : isObsidianTheme
                                ? 'rgba(255, 255, 255, 0.06)'
                                : '#F4F1EA',
                            borderColor: active ? activeChipBg : activePalette.hairline,
                          },
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.categoryGridChipText,
                            { color: active ? solidAccentText : activePalette.ink },
                          ]}
                        >
                          {cat.label}
                        </Text>
                        {count > 0 ? (
                          <Text
                            style={[
                              styles.categoryGridChipCount,
                              {
                                color: active
                                  ? isObsidianTheme
                                    ? 'rgba(8, 22, 17, 0.78)'
                                    : 'rgba(255, 255, 255, 0.85)'
                                  : activePalette.subtle,
                              },
                            ]}
                          >
                            {count}
                          </Text>
                        ) : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}
            </View>
          ) : null}

          {/* 3. 主体内容区：影视/短剧完整频道 / 漫画空源引导 / 加载态 / 空书源态 / Store 2.0 发现页 / 分类页 */}
          {isStreamVideoChannel ? (
            activeStreamChannelSources.length === 0 ? (
              <View style={styles.comicOnboardCard}>
                <View style={styles.comicOnboardHeader}>
                  <Text style={styles.comicOnboardTitle}>
                    {isDramaChannel ? '在线短剧' : '在线影视'}
                  </Text>
                  <Text style={styles.comicOnboardSub}>
                    {isDramaChannel
                      ? '一键启用实测竖屏短剧源，爽文、都市、甜宠、古装与 AI 短剧即点即看。'
                      : '添加片源后，可在晴语内选片、观看直播与继续播放。'}
                  </Text>
                </View>

                <View style={styles.comicOnboardPresetList}>
                  {(isDramaChannel ? dramaOnboardingPresets : videoOnboardingPresets).map((preset) => {
                    const isAdding = addingPresetId === preset.id;
                    return (
                      <Pressable
                        key={preset.id}
                        onPress={() => void handleOnboardingEnablePreset(preset)}
                        disabled={Boolean(addingPresetId)}
                        accessibilityRole="button"
                        accessibilityLabel={`一键启用 ${preset.name}`}
                        style={({ pressed }) => [
                          styles.comicOnboardPresetRow,
                          pressed && styles.tactilePressed,
                          Boolean(addingPresetId) && !isAdding && { opacity: 0.6 },
                        ]}
                      >
                        <View style={styles.comicOnboardPresetCopy}>
                          <Text
                            style={styles.comicOnboardPresetTitle}
                            numberOfLines={1}
                          >
                            {preset.name}
                          </Text>
                          <Text
                            style={styles.comicOnboardPresetDesc}
                            numberOfLines={2}
                          >
                            {preset.description}
                          </Text>
                        </View>
                        <View style={styles.comicOnboardPresetActionPill}>
                          {isAdding ? (
                            <ActivityIndicator size="small" color="#FFFFFF" />
                          ) : (
                            <>
                              <PlusIcon size={12} color="#FFFFFF" strokeWidth={2.4} />
                              <Text style={styles.comicOnboardPresetActionText}>
                                启用
                              </Text>
                            </>
                          )}
                        </View>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.comicOnboardFooterRow}>
                  <Pressable
                    onPress={() => setSourceMarketMode('discover')}
                    accessibilityRole="button"
                    accessibilityLabel={isDramaChannel ? '浏览全部精选剧源' : '浏览全部精选片源'}
                    style={({ pressed }) => [
                      styles.comicOnboardMarketBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={styles.comicOnboardMarketBtnText}>
                      {isDramaChannel ? '浏览全部精选剧源' : '浏览全部精选片源'}
                    </Text>
                    <ChevronIcon size={13} color="#D8F2E6" />
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={[styles.videoDiscoveryStack, width > 0 && width < 600 && styles.videoDiscoveryStackCompact]}>
                {videoSpotlight ? <VideoSpotlight video={videoSpotlight} drama={isDramaChannel} compact={compactVideo} onPlay={() => openVideoDetail(videoSpotlight)} /> : null}
                {activeVideoData || visibleVideoCategories.length > 0 ? (
                  <VideoCatalogTools
                    key={activeVideoSourceId}
                    live={videoBrowseMode === 'live'}
                    drama={isDramaChannel}
                    chineseAnimation={activeVideoIsChineseAnimation}
                    compact={compactVideo}
                    categories={visibleVideoCategories}
                    categoryId={videoCategoryId}
                    onCategory={(id) => setVideoCategory(id && activeVideoSourceId ? { sourceId: activeVideoSourceId, id } : null)}
                    years={availableVideoYears}
                    filters={videoFilterState}
                    onFilters={setVideoFilterState}
                    viewMode={libraryViewMode}
                    onViewMode={setLibraryViewMode}
                  />
                ) : null}
                {!activeVideoData ? (
                  videoLoading || !videoError ? (
                    <PaperCard style={[styles.stateCard, { backgroundColor: activePalette.surfaceTranslucent, borderColor: activePalette.hairline }, storeGlassCardShadow]}>
                      <ActivityIndicator size="small" color={activePalette.pine} />
                      <Text {...DAWN_SERIF_WEB_ATTR} style={[styles.stateTitle, { color: activePalette.ink }]}>
                        {isDramaChannel ? '正在加载剧单…' : videoBrowseMode === 'live' ? '正在加载直播频道…' : '正在加载片库…'}
                      </Text>
                    </PaperCard>
                  ) : (
                    <PaperCard style={[styles.stateCard, { backgroundColor: activePalette.surfaceTranslucent, borderColor: activePalette.hairline }, storeGlassCardShadow]}>
                      <BookIcon size={28} color={activePalette.pine} />
                      <Text {...DAWN_SERIF_WEB_ATTR} style={[styles.stateTitle, { color: activePalette.ink }]}>
                        {isDramaChannel ? '剧源暂时无法连接' : '片源暂时无法连接'}
                      </Text>
                      <Text style={[styles.stateSub, { color: activePalette.muted }]} accessibilityRole="alert">
                        {videoError || `请检查网络后重试，或点击「发现${sourceNoun}」切换其他快速源。`}
                      </Text>
                      <View
                        style={{
                          flexDirection: 'row',
                          flexWrap: 'wrap',
                          justifyContent: 'center',
                          gap: 10,
                          marginTop: 6,
                        }}
                      >
                        <PrimaryButton
                          label="重新加载"
                          fullWidth={false}
                          onPress={handleRetryVideoCatalog}
                        />
                        <SecondaryButton
                          label={`切换已添加的${sourceNoun}`}
                          fullWidth={false}
                          onPress={() => setSourceMarketMode('switch')}
                        />
                      </View>
                    </PaperCard>
                  )
                ) : (
                  <View style={styles.sectionBlock}>
                    {unavailableLiveSections?.length ? (
                      <View
                        style={[
                          styles.liveSectionsNotice,
                          {
                            backgroundColor: isObsidianTheme ? activePalette.warmSoft : '#FAF6EB',
                            borderColor: isObsidianTheme ? activePalette.warmBorder : '#E6D8BE',
                          },
                        ]}
                      >
                        <View style={styles.liveSectionsNoticeCopy}>
                          <Text style={[styles.liveSectionsNoticeTitle, { color: activePalette.ink }]} accessibilityLiveRegion="polite">部分直播分类暂未加载</Text>
                          <Text style={[styles.liveSectionsNoticeDetails, { color: activePalette.muted }]} numberOfLines={2}>
                            {videoError ?? unavailableLiveSections.join('、')}
                          </Text>
                        </View>
                        <Pressable
                          onPress={handleRetryVideoCatalog}
                          hitSlop={resolveTouchHitSlop(36)}
                          disabled={videoLoading}
                          accessibilityRole="button"
                          accessibilityLabel="重试未加载的直播分类"
                          accessibilityState={{ busy: videoLoading, disabled: videoLoading }}
                          style={({ pressed }) => [styles.liveSectionsRetry, pressed && styles.tactilePressed]}
                        >
                          {videoLoading ? (
                            <ActivityIndicator size="small" color={activePalette.pine} />
                          ) : (
                            <RefreshIcon size={13} color={activePalette.pine} />
                          )}
                          <Text style={[styles.liveSectionsRetryText, { color: activePalette.pine }]}>{videoLoading ? '加载中' : '重试'}</Text>
                        </Pressable>
                      </View>
                    ) : null}
                    {filteredVideoItems.length === 0 ? (
                      <PaperCard style={[styles.filterEmptyCard, { backgroundColor: activePalette.surfaceTranslucent, borderColor: activePalette.hairline }]}>
                        <Text style={[styles.filterEmptyTitle, { color: activePalette.muted }]}>
                          {rawVideoItems.length > 0
                            ? '当前筛选条件下没有结果'
                            : isDramaChannel ? '这个分类暂无短剧' : videoBrowseMode === 'live' ? '这个分类暂无频道' : '这个分类暂无影片'}
                        </Text>
                        {rawVideoItems.length > 0 ? (
                          <Pressable
                            onPress={() => setVideoFilterState(DEFAULT_VIDEO_FILTER_STATE)}
                            hitSlop={resolveTouchHitSlop(36)}
                            accessibilityRole="button"
                            style={({ pressed }) => [
                              styles.filterResetBtn,
                              { backgroundColor: activePalette.pineSoft },
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            <Text style={[styles.filterResetBtnText, { color: activePalette.pine }]}>重置筛选</Text>
                          </Pressable>
                        ) : null}
                      </PaperCard>
                    ) : libraryViewMode === 'list' ? (
                      <View style={styles.libraryListStack}>
                        {visibleVideoItems.map((video) => (
                          <VideoListRow
                            key={video.id}
                            video={video}
                            watchRecord={activeVideoWatchById.get(video.id)}
                            onPress={() => openVideoDetail(video)}
                          />
                        ))}
                      </View>
                    ) : (
                      <View style={styles.coverGridStack}>
                        {visibleVideoRows.map((row, rowIdx) => (
                          <View key={rowIdx} style={[styles.coverGridRow, isCompact && styles.coverGridRowCompact]}>
                            {row.map((video) => video.isLive && videoBrowseMode === 'live' ? (
                              <VideoLiveChannelCard key={video.id} video={video} onPress={() => openVideoDetail(video)} />
                            ) : (
                              <View key={video.id} style={styles.coverGridCell}>
                                <VideoPosterCard
                                  video={video}
                                  width={comicGridWidth}
                                  watchRecord={activeVideoWatchById.get(video.id)}
                                  onPress={() => openVideoDetail(video)}
                                />
                              </View>
                            ))}
                            {Array.from({ length: videoGridColumns - row.length }, (_, index) => (
                              <View key={`empty-${index}`} style={styles.coverGridCell} />
                            ))}
                          </View>
                        ))}
                      </View>
                    )}
                    {canRevealMoreVideos || activeVideoData.nextPage !== null ? (
                      <Pressable
                        onPress={() => {
                          if (canRevealMoreVideos) {
                            setRenderedLibraryCount((previous) => Math.min(filteredVideoItems.length, previous + STORE_RENDER_BATCH_SIZE));
                          } else {
                            void handleLoadMoreVideoPage();
                          }
                        }}
                        disabled={videoLoadingMore}
                        accessibilityRole="button"
                        accessibilityState={{ busy: videoLoadingMore, disabled: videoLoadingMore }}
                        style={({ pressed }) => [
                          styles.loadMoreBtn,
                          {
                            backgroundColor: activePalette.pineSoft,
                            borderColor: activePalette.pineBorder,
                          },
                          storeGlassPillShadow,
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <View style={styles.loadMoreRemoteInner}>
                          {videoLoadingMore ? <ActivityIndicator size="small" color={activePalette.pine} /> : null}
                          <Text style={[styles.loadMoreRemoteText, { color: activePalette.pine }]}>
                            {videoLoadingMore ? '正在加载…' : videoBrowseMode === 'live' ? '加载更多频道' : '加载更多影片'}
                          </Text>
                        </View>
                      </Pressable>
                    ) : null}
                  </View>
                )}
              </View>
            )
          ) : isComicChannel && comicChannelSources.length === 0 ? (
            <View style={styles.comicOnboardCard}>
              <View style={styles.comicOnboardHeader}>
                <View style={styles.comicOnboardEyebrowPill}>
                  <CompassIcon size={12} color="#8CE2C0" />
                  <Text style={styles.comicOnboardEyebrowText}>
                    双模漫画馆 · 条漫竖滑 &amp; 日漫双页
                  </Text>
                </View>
                <Text style={styles.comicOnboardTitle}>
                  一键开启在线追漫
                </Text>
                <Text style={styles.comicOnboardSub}>
                  选择一个漫画源即可查看目录，打开章节时再加载页图。
                </Text>
              </View>

              <View style={styles.comicOnboardPresetList}>
                {comicOnboardingPresets.map((preset) => {
                  const isAdding = addingPresetId === preset.id;
                  return (
                    <Pressable
                      key={preset.id}
                      onPress={() => void handleOnboardingEnablePreset(preset)}
                      disabled={Boolean(addingPresetId)}
                      accessibilityRole="button"
                      accessibilityLabel={`一键启用 ${preset.name}`}
                      style={({ pressed }) => [
                        styles.comicOnboardPresetRow,
                        pressed && styles.tactilePressed,
                        Boolean(addingPresetId) && !isAdding && { opacity: 0.6 },
                      ]}
                    >
                      <View style={styles.comicOnboardPresetCopy}>
                        <Text style={styles.comicOnboardPresetTitle} numberOfLines={1}>
                          {preset.name}
                        </Text>
                        <Text style={styles.comicOnboardPresetDesc} numberOfLines={2}>
                          {preset.description}
                        </Text>
                      </View>
                      <View style={styles.comicOnboardPresetActionPill}>
                        {isAdding ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : (
                          <>
                            <PlusIcon size={12} color="#FFFFFF" strokeWidth={2.4} />
                            <Text style={styles.comicOnboardPresetActionText}>
                              启用
                            </Text>
                          </>
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.comicOnboardFooterRow}>
                <Pressable
                  onPress={() => setSourceMarketMode('discover')}
                  accessibilityRole="button"
                  accessibilityLabel="浏览全部精选漫源"
                  style={({ pressed }) => [
                    styles.comicOnboardMarketBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text style={styles.comicOnboardMarketBtnText}>
                    浏览全部精选漫源
                  </Text>
                  <ChevronIcon size={13} color="#D8F2E6" />
                </Pressable>
                <Pressable
                  onPress={() =>
                    router.push('/(tabs)/knowledge?openImport=1' as Href)
                  }
                  accessibilityRole="button"
                  accessibilityLabel="导入本地 CBZ 漫画"
                  style={({ pressed }) => [
                    styles.comicOnboardGhostBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text style={styles.comicOnboardGhostBtnText}>
                    导入本地 CBZ
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : !activeCatalog ? (
            bookSourceLoading ? (
              <PaperCard style={[styles.stateCard, { backgroundColor: activePalette.surfaceTranslucent, borderColor: activePalette.hairline }, storeGlassCardShadow]}>
                <ActivityIndicator
                  size="small"
                  color={activePalette.pine}
                />
                <Text {...DAWN_SERIF_WEB_ATTR} style={[styles.stateTitle, { color: activePalette.ink }]}>
                  {isComicChannel ? '正在连接漫画源…' : '正在整理书架与封面…'}
                </Text>
                <Text style={[styles.stateSub, { color: activePalette.muted }]}>
                  {isComicChannel
                    ? resolvedActiveSource?.name
                    : '稍等片刻，真实书封与分类书目即将呈现。'}
                </Text>
              </PaperCard>
            ) : (
              <PaperCard style={[styles.stateCard, { backgroundColor: activePalette.surfaceTranslucent, borderColor: activePalette.hairline }, storeGlassCardShadow]}>
                <BookIcon
                  size={28}
                  color={activePalette.pine}
                />
                <Text {...DAWN_SERIF_WEB_ATTR} style={[styles.stateTitle, { color: activePalette.ink }]}>
                  {resolvedActiveSource
                    ? isComicChannel
                      ? '漫源暂时无法连接'
                      : '书源暂时无法连接'
                    : '连接你的在线书源'}
                </Text>
                <Text style={[styles.stateSub, { color: activePalette.muted }]}>
                  {resolvedActiveSource
                    ? activeCatalogStatus?.error || '请检查网络或源地址后重试，也可以切换其他来源。'
                    : '晴语不包含内置书库。一键发现精选公开 OPDS 书源，或导入你的本地电子书。'}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 10, marginTop: 6 }}>
                  {resolvedActiveSource ? (
                    <PrimaryButton
                      label="重新加载"
                      fullWidth={false}
                      onPress={() => {
                        if (activeSourceId) {
                          void loadBookSourceCatalog(activeSourceId, { forceRefresh: true });
                        }
                      }}
                    />
                  ) : (
                    <PrimaryButton
                      label="＋ 发现精选书源"
                      fullWidth={false}
                      onPress={() => setSourceMarketMode('discover')}
                    />
                  )}
                  <SecondaryButton
                    label={resolvedActiveSource ? '换一个可用源' : '导入本地图书'}
                    fullWidth={false}
                    onPress={() => {
                      if (resolvedActiveSource) {
                        setSourceMarketMode(activeChannelSources.length > 1 ? 'switch' : 'discover');
                      } else {
                        router.push('/(tabs)/knowledge?openImport=1' as Href);
                      }
                    }}
                  />
                </View>
              </PaperCard>
            )
          ) : activeTabId === FEATURED_TAB_ID ? (
            <View style={[styles.mainStack, width > 0 && width < 600 && styles.mainStackCompact]}>
              {/* 3A. Store 2.0 Hero 轮播 */}
              {!showComicDirectory && heroCarouselItems.length > 0 ? (
                <StoreHeroCarousel
                  items={heroCarouselItems}
                  variant={isComicChannel ? 'comic' : 'book'}
                  primaryLabel={isComicChannel ? '开始追漫' : '聊这本'}
                  detailLabel="详情"
                  renderBookCover={
                    isComicChannel
                      ? undefined
                      : (item, w, h) => {
                          const coverColor =
                            item.coverColor ?? BOOK_COVER_PALETTE[0]!.coverColor;
                          return (
                            <Dawn3DBookCover
                              width={w}
                              height={h}
                              coverUri={item.coverUri}
                              coverColor={coverColor}
                              coverAccent={resolveCoverAccentForColor(coverColor)}
                              title={item.title}
                              code={item.code}
                              showRibbon={false}
                              shelved={Boolean(item.shelved)}
                            />
                          );
                        }
                  }
                  onPrimaryPress={(item) => {
                    if (!item.book) return;
                    if (isComicChannel) {
                      if (item.book.format === 'comic' && resolvedActiveSource &&
                          detectComicPreviewProtocol(item.book, resolvedActiveSource, activeCatalog)) {
                        openOnlineComicReader(item.book, activeSourceId);
                        return;
                      }
                      const status = findBookImportStatusForCatalogBook(
                        item.book,
                        activeSourceId
                      );
                      if (status.importedBookId) {
                        handleOpenBookReader(status.importedBookId);
                      } else {
                        openBookDetail(item.book);
                      }
                    } else {
                      void handleStartDialogueWithBook(item.book);
                    }
                  }}
                  onDetailPress={(item) => {
                    if (item.book) {
                      openBookDetail(item.book);
                    }
                  }}
                />
              ) : null}

              {/* 3B. 4 宫格快捷入口条 */}
              {!showComicDirectory ? (
                <StoreQuickLinksBar
                  items={quickLinkItems}
                  variant={isComicChannel ? 'comic' : 'book'}
                />
              ) : null}

              {/* 3C. 主题横向书架 / 漫架（首帧优先绘制首屏 Hero 与快捷入口，次帧挂载首屏下方重区块消除切页掉帧） */}
              {belowFoldReady && !showComicDirectory && curatedShelves.length > 0 ? (
                <View
                  style={styles.shelvesGroupStack}
                  onLayout={(e) => {
                    shelvesYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  {curatedShelves.map((shelf) => (
                    <StoreHorizontalShelf
                      key={shelf.id}
                      title={shelf.title}
                      subtitle={shelf.subtitle}
                      badge={shelf.badge}
                      seeAllLabel="全部"
                      onSeeAll={() => scrollToSection('library')}
                      items={shelf.books}
                      keyExtractor={(item) => `${shelf.id}-${item.id}`}
                      itemGap={isComicChannel ? 12 : 14}
                      renderItem={(book) => {
                        const coverUri = resolveCoverUri(book);
                        const shelved = importedCatalogIdSet.has(book.id);
                        if (isComicChannel || isComicBookFormat(book.format)) {
                          return (
                            <ComicPosterCard
                              book={book}
                              coverUri={coverUri}
                              badgeMeta={toComicBadgeMetaLike(book, activeCatalog)}
                              shelved={shelved}
                              width={isWide ? 142 : 124}
                              onPress={() => openBookDetail(book)}
                            />
                          );
                        }
                        const coverColor = resolveDimensionCoverColor(
                          book.dimension,
                          book.coverColor,
                          book.id
                        );
                        const coverAccent = resolveCoverAccentForColor(coverColor);
                        const topScenario =
                          primaryScenarioByBookId.get(book.id) ?? null;
                        const shelfBookW = isWide ? 114 : 100;
                        return (
                          <Pressable
                            {...webCardLiftAttr}
                            onPress={() => openBookDetail(book)}
                            accessibilityRole="button"
                            accessibilityLabel={`查看《${book.title}》`}
                            style={({ pressed }) => [
                              styles.shelfBookCard,
                              { width: shelfBookW + 8 },
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            <Dawn3DBookCover
                              width={shelfBookW}
                              height={Math.round(shelfBookW * 1.43)}
                              coverUri={coverUri}
                              coverColor={coverColor}
                              coverAccent={coverAccent}
                              title={book.title}
                              code={book.code}
                              angled={false}
                              showRibbon={shelved}
                              showFloorShadow={false}
                              shelved={shelved}
                            />
                            <View style={styles.shelfBookMeta}>
                              <Text
                                {...DAWN_SERIF_WEB_ATTR}
                                style={[styles.shelfBookTitle, { color: activePalette.ink }]}
                                numberOfLines={2}
                              >
                                {book.title}
                              </Text>
                              <Text
                                style={[
                                  styles.shelfBookCue,
                                  { color: isObsidianTheme ? activePalette.pine : '#4B6E64' },
                                ]}
                                numberOfLines={1}
                              >
                                {topScenario
                                  ? topScenario.tag
                                  : book.author ||
                                    categoryLabelMap.get(book.categoryId) ||
                                    DIMENSION_META[book.dimension].label}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      }}
                    />
                  ))}
                </View>
              ) : null}

              {/* 3D. TOP 9 排行榜 */}
              {belowFoldReady && !showComicDirectory && rankingCardEntries.length > 0 ? (
                <View
                  onLayout={(e) => {
                    rankingsYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  <StoreRankingBoard
                    title={isComicChannel ? '当前漫源排行' : '人气精读榜 TOP 9'}
                    subtitle={
                      isComicChannel
                        ? '按封面完整度、连载话数与人气综合排布'
                        : '按经典口碑与书目热度精选排布'
                    }
                    entries={rankingCardEntries}
                    variant={isComicChannel ? 'comic' : 'book'}
                    seeAllLabel={isComicChannel ? '全部漫画' : '全部书库'}
                    onSeeAll={() => scrollToSection('library')}
                    onPressItem={(entry) => openBookDetail(entry.book)}
                    renderBookMiniCover={
                      isComicChannel
                        ? undefined
                        : (entry, w, h) => {
                            const coverColor = resolveDimensionCoverColor(
                              entry.book.dimension,
                              entry.book.coverColor,
                              entry.book.id
                            );
                            return (
                              <Dawn3DBookCover
                                width={w}
                                height={h}
                                coverUri={entry.coverUri}
                                coverColor={coverColor}
                                coverAccent={resolveCoverAccentForColor(coverColor)}
                                title={entry.book.title}
                                code={entry.book.code}
                                angled={false}
                                showRibbon={false}
                                shelved={Boolean(entry.shelved)}
                              />
                            );
                          }
                    }
                  />
                </View>
              ) : null}

              {/* 3E. 全部书库 / 全部漫画 + 筛选排序条 + 网格/列表视图 + 无限滚动翻页 */}
              {belowFoldReady || showComicDirectory ? (
              <View
                style={styles.sectionBlock}
                onLayout={(e) => {
                  libraryYRef.current = e.nativeEvent.layout.y;
                }}
              >
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionTitleCopy}>
                    <Text {...DAWN_SERIF_WEB_ATTR} style={[styles.sectionTitle, { color: activePalette.ink }]}>
                      {isComicChannel
                        ? '漫画目录'
                        : activeCatalog.totalResults && activeCatalog.totalResults > activeCatalog.books.length
                          ? `全部书库（已载入 ${activeCatalog.books.length} / 约 ${activeCatalog.totalResults.toLocaleString('zh-CN')} 本）`
                          : activeCatalog.nextPageUrl || activeCatalog.categories.some((cat) => Boolean(cat.nextPageUrl))
                            ? `全部书库（已载入 ${activeCatalog.books.length} 本+）`
                            : activeCatalog.searchUrlTemplate
                              ? `书库推荐（当前 ${activeCatalog.books.length} 本 · 支持全站搜索）`
                              : `全部书库（${activeCatalog.books.length} 本）`}
                    </Text>
                    {!isComicChannel ? (
                      <Text style={[styles.sectionSub, { color: activePalette.subtle }]} numberOfLines={1}>
                        支持按入架状态与格式筛选，点击封面开始阅读或对话
                      </Text>
                    ) : null}
                  </View>
                </View>

                <StoreFilterSortBar
                  variant={isComicChannel ? 'comic' : 'book'}
                  filter={filterState}
                  onChangeFilter={setFilterState}
                  viewMode={libraryViewMode}
                  onChangeViewMode={setLibraryViewMode}
                  totalCount={isComicChannel ? undefined : rankedFeaturedPool.length}
                  filteredCount={isComicChannel ? undefined : filteredLibraryBooks.length}
                  availableFormats={availableFormatsInCatalog}
                  availableComicHints={
                    isComicChannel ? availableComicHintsInCatalog : undefined
                  }
                />

                {filteredLibraryBooks.length === 0 ? (
                  <PaperCard style={[styles.filterEmptyCard, { backgroundColor: activePalette.surfaceTranslucent, borderColor: activePalette.hairline }]}>
                    <Text style={[styles.filterEmptyTitle, { color: activePalette.muted }]}>
                      当前筛选条件下暂无{isComicChannel ? '漫画' : '书目'}
                    </Text>
                    <Pressable
                      onPress={() => setFilterState(DEFAULT_STORE_FILTER_STATE)}
                      hitSlop={resolveTouchHitSlop(36)}
                      accessibilityRole="button"
                      accessibilityLabel="重置全部筛选条件"
                      style={({ pressed }) => [
                        styles.filterResetBtn,
                        { backgroundColor: activePalette.pineSoft },
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text style={[styles.filterResetBtnText, { color: activePalette.pine }]}>重置筛选</Text>
                    </Pressable>
                  </PaperCard>
                ) : libraryViewMode === 'grid' ? (
                  renderBookGrid(visibleLibraryRows, 'library')
                ) : (
                  renderBookList(visibleLibraryBooks, 'library-list')
                )}

                {comicDirectoryMoreAction}
                {!isComicChannel && renderedLibraryCount < filteredLibraryBooks.length ? (
                  <Pressable
                    onPress={() =>
                      setRenderedLibraryCount((prev) =>
                        Math.min(
                          filteredLibraryBooks.length,
                          prev + STORE_RENDER_BATCH_SIZE
                        )
                      )
                    }
                    accessibilityRole="button"
                    accessibilityLabel="展开更多书目"
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      {
                        backgroundColor: activePalette.surfaceTranslucent,
                        borderColor: activePalette.hairline,
                      },
                      storeGlassPillShadow,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={[styles.loadMoreText, { color: activePalette.pine }]}>
                      展开更多（已显示{' '}
                      {Math.min(renderedLibraryCount, filteredLibraryBooks.length)}{' '}
                      / {filteredLibraryBooks.length}{' '}
                      本，下滑自动加载）
                    </Text>
                  </Pressable>
                ) : null}

                {!isComicChannel && activeCatalog.nextPageUrl ? (
                  <Pressable
                    onPress={() => void handleLoadMoreRemoteBooks()}
                    disabled={bookSourceLoadingMore}
                    accessibilityRole="button"
                    accessibilityLabel="继续加载下一页书目"
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      {
                        backgroundColor: activePalette.pineSoft,
                        borderColor: activePalette.pineBorder,
                      },
                      storeGlassPillShadow,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    {bookSourceLoadingMore ? (
                      <View style={styles.loadMoreRemoteInner}>
                        <ActivityIndicator size="small" color={activePalette.pine} />
                        <Text style={[styles.loadMoreRemoteText, { color: activePalette.pine }]}>
                          正在自动加载下一页书目…
                        </Text>
                      </View>
                    ) : (
                      <Text style={[styles.loadMoreRemoteText, { color: activePalette.pine }]}>
                        继续加载下一页（已载入 {activeCatalog.books.length}{' '}
                        本，下滑自动续载）
                      </Text>
                    )}
                  </Pressable>
                ) : null}
              </View>
              ) : null}
            </View>
          ) : (
            /* 分类视图：精简顶部重复标题 + 紧凑筛选排序条 + 网格/列表 */
            <View style={styles.mainStack}>
              <View style={styles.categoryContentBlock}>
                <StoreFilterSortBar
                  variant={isComicChannel ? 'comic' : 'book'}
                  filter={filterState}
                  onChangeFilter={setFilterState}
                  viewMode={libraryViewMode}
                  onChangeViewMode={setLibraryViewMode}
                  filteredCount={isComicChannel ? undefined : activeCategoryBooks.length}
                  availableFormats={availableFormatsInCatalog}
                  availableComicHints={
                    isComicChannel ? availableComicHintsInCatalog : undefined
                  }
                />

                {activeCategoryBooks.length === 0 ? (
                  <PaperCard style={[styles.filterEmptyCard, { backgroundColor: activePalette.surfaceTranslucent, borderColor: activePalette.hairline }]}>
                    <Text style={[styles.filterEmptyTitle, { color: activePalette.muted }]}>
                      当前筛选条件下暂无{isComicChannel ? '漫画' : '书目'}
                    </Text>
                    <Pressable
                      onPress={() => setFilterState(DEFAULT_STORE_FILTER_STATE)}
                      hitSlop={resolveTouchHitSlop(36)}
                      accessibilityRole="button"
                      accessibilityLabel="重置筛选条件"
                      style={({ pressed }) => [
                        styles.filterResetBtn,
                        { backgroundColor: activePalette.pineSoft },
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text style={[styles.filterResetBtnText, { color: activePalette.pine }]}>重置筛选</Text>
                    </Pressable>
                  </PaperCard>
                ) : libraryViewMode === 'grid' ? (
                  renderBookGrid(visibleCategoryRows, `cat-${activeTabId}`)
                ) : (
                  renderBookList(visibleCategoryBooks, `cat-list-${activeTabId}`)
                )}

                {comicDirectoryMoreAction}
                {!isComicChannel && renderedLibraryCount < activeCategoryBooks.length ? (
                  <Pressable
                    onPress={() =>
                      setRenderedLibraryCount((prev) =>
                        Math.min(
                          activeCategoryBooks.length,
                          prev + STORE_RENDER_BATCH_SIZE
                        )
                      )
                    }
                    accessibilityRole="button"
                    accessibilityLabel="展开更多分类书目"
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      {
                        backgroundColor: activePalette.surfaceTranslucent,
                        borderColor: activePalette.hairline,
                      },
                      storeGlassPillShadow,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={[styles.loadMoreText, { color: activePalette.pine }]}>
                      展开更多（已显示{' '}
                      {Math.min(renderedLibraryCount, activeCategoryBooks.length)}{' '}
                      / {activeCategoryBooks.length}{' '}
                      本，下滑自动加载）
                    </Text>
                  </Pressable>
                ) : null}

                {!isComicChannel && activeRemoteNextPageUrl ? (
                  <Pressable
                    onPress={() => void handleLoadMoreRemoteBooks()}
                    disabled={bookSourceLoadingMore}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      {
                        backgroundColor: activePalette.pineSoft,
                        borderColor: activePalette.pineBorder,
                      },
                      storeGlassPillShadow,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    {bookSourceLoadingMore ? (
                      <View style={styles.loadMoreRemoteInner}>
                        <ActivityIndicator size="small" color={activePalette.pine} />
                        <Text style={[styles.loadMoreRemoteText, { color: activePalette.pine }]}>
                          正在拉取{activeCategory ? `「${activeCategory.label}」` : ''}下一页书目…
                        </Text>
                      </View>
                    ) : (
                      <Text style={[styles.loadMoreRemoteText, { color: activePalette.pine }]}>
                        {activeCategory && activeRemoteCategoryId
                          ? `加载更多「${activeCategory.label}」（当前 ${activeCategoryBooks.length} 本）`
                          : `加载下一页更多书目（已载入 ${activeCatalog.books.length} 本）`}
                      </Text>
                    )}
                  </Pressable>
                ) : null}
              </View>

              {/* 「从一个场景开始」丝绸轻卡（仅图书频道） */}
              {!isComicChannel && visibleCategoryScenarios.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <View style={styles.sectionHeaderRow}>
                    <View style={styles.sectionTitleCopy}>
                      <Text
                        {...DAWN_SERIF_WEB_ATTR}
                        style={[styles.sectionTitle, { color: activePalette.ink }]}
                      >
                        从一个场景开始
                      </Text>
                      <Text style={[styles.sectionSub, { color: activePalette.subtle }]} numberOfLines={1}>
                        点一个具体问题，直接带入对应书目开口练
                      </Text>
                    </View>
                    {categoryScenariosPool.length > 4 ? (
                      <Pressable
                        onPress={() =>
                          setScenarioBatchIndex((prev) => prev + 1)
                        }
                        hitSlop={resolveTouchHitSlop(40)}
                        accessibilityRole="button"
                        accessibilityLabel="换一组练习场景"
                        style={({ pressed }) => [
                          styles.shuffleBtn,
                          {
                            backgroundColor: activePalette.surfaceTranslucent,
                            borderColor: activePalette.hairline,
                          },
                          storeGlassPillShadow,
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <RefreshIcon size={12} color={activePalette.pine} />
                        <Text style={[styles.shuffleBtnText, { color: activePalette.pine }]}>换一组</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <View style={styles.scenarioStack}>
                    {visibleCategoryScenarios.map((sc) => {
                      const isBusy = startingScenarioId === sc.id;
                      return (
                        <Pressable
                          key={sc.id}
                          {...webCardLiftAttr}
                          onPress={() => void handleStartCategoryScenario(sc)}
                          accessibilityRole="button"
                          accessibilityLabel={`开始情景对话：${sc.tag}，${sc.promptLine1}`}
                          style={({ pressed }) => [
                            styles.scenarioCard,
                            {
                              backgroundColor: activePalette.surfaceTranslucent,
                              borderColor: activePalette.hairline,
                            },
                            storeGlassCardShadow,
                            pressed && styles.tactilePressed,
                          ]}
                        >
                          <View style={styles.scenarioCardBody}>
                            <Text
                              style={[styles.scenarioTagLine, { color: activePalette.pine }]}
                              numberOfLines={1}
                            >
                              {sc.tag} · 面对{sc.role}
                            </Text>
                            <Text
                              {...DAWN_SERIF_WEB_ATTR}
                              style={[styles.scenarioPrompt, { color: activePalette.ink }]}
                              numberOfLines={2}
                            >
                              “{sc.promptLine1}
                              {sc.promptLine2}”
                            </Text>
                          </View>
                          <View style={styles.scenarioActionCol}>
                            {isBusy ? (
                              <ActivityIndicator
                                size="small"
                                color={activePalette.pine}
                              />
                            ) : (
                              <View style={[styles.scenarioGoPill, { backgroundColor: activePalette.pineSoft }]}>
                                <MicIcon size={12} color={activePalette.pine} />
                                <Text style={[styles.scenarioGoText, { color: activePalette.pine }]}>去聊</Text>
                              </View>
                            )}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </View>
          )}
          </ScrollView>
        </ScreenShell>
      </Animated.View>

      {/* 搜索书城 / 漫画 / 影视 Sheet（支持「当前源」与「全源聚合」+ 关键词高亮 + 在线全库检索） */}
      <SheetModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        title={
          isStreamVideoChannel
            ? videoSearchLabel
            : isComicChannel
              ? '搜索漫画'
              : '搜索书城'
        }
        subtitle={
          isStreamVideoChannel
            ? searchScope === 'all'
              ? `跨 ${activeStreamChannelSources.length} 个已启用${sourceNoun}实时全库检索`
              : videoBrowseMode === 'live'
                ? `当前片源「${resolvedActiveVideoSource?.name ?? sourceNoun}」支持搜索全部直播频道`
                : activeVideoData
                  ? `当前${sourceNoun}「${resolvedActiveVideoSource?.name ?? ''}」已载入 ${activeVideoData.items.length} 部，支持在线全库搜索`
                  : isDramaChannel ? '支持在线检索当前短剧源全库' : '支持在线检索当前影视源全库'
            : searchScope === 'all'
              ? `跨 ${activeChannelSources.length} 个已启用${isComicChannel ? '漫源' : '书源'}实时聚合检索${crossSourceRemoteCapableCount > 0 ? `（${crossSourceRemoteCapableCount} 个支持在线全库）` : ''}`
              : resolvedActiveSource
                ? hasRemoteSearchTemplate(activeSourceId)
                  ? `当前源「${resolvedActiveSource.name}」${currentSingleSourceCatalog ? `已载入 ${currentSingleSourceCatalog.books.length} ${isComicChannel ? '部' : '本'}，` : ''}支持在线全库搜索`
                  : currentSingleSourceCatalog
                    ? `当前源「${resolvedActiveSource.name}」已载入 ${currentSingleSourceCatalog.books.length} ${isComicChannel ? '部' : '本'}（仅支持搜已加载目录，可切全源聚合）`
                    : `当前源「${resolvedActiveSource.name}」尚未加载目录`
                : isComicChannel
                  ? '检索漫画目录'
                  : '检索书城目录'
        }
      >
        <View style={styles.searchSheetBody}>
          {/* 搜索范围切换：当前源 ｜ 全源聚合 */}
          <View
            style={[
              styles.searchScopeTrack,
              {
                backgroundColor: isObsidianTheme ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 40, 34, 0.06)',
                borderColor: activePalette.hairline,
              },
            ]}
            accessibilityRole="tablist"
          >
            <Pressable
              onPress={() => {
                if (searchScope !== 'current') {
                  cancelInFlightRemoteSearch();
                  setSearchScope('current');
                }
              }}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="tab"
              accessibilityState={{ selected: searchScope === 'current' }}
              style={({ pressed }) => [
                styles.searchScopeBtn,
                searchScope === 'current' &&
                  (isObsidianTheme
                    ? { backgroundColor: activePalette.pine }
                    : isComicChannel || isStreamVideoChannel
                      ? styles.searchScopeBtnActiveComic
                      : styles.searchScopeBtnActiveBook),
                pressed && styles.tactilePressed,
              ]}
            >
              <Text
                style={[
                  styles.searchScopeText,
                  { color: searchScope === 'current' ? solidAccentText : activePalette.muted },
                  searchScope === 'current' && { fontWeight: '700' },
                ]}
              >
                当前源
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (searchScope !== 'all') {
                  cancelInFlightRemoteSearch();
                  setSearchScope('all');
                }
              }}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="tab"
              accessibilityState={{ selected: searchScope === 'all' }}
              style={({ pressed }) => [
                styles.searchScopeBtn,
                searchScope === 'all' &&
                  (isObsidianTheme
                    ? { backgroundColor: activePalette.pine }
                    : isComicChannel || isStreamVideoChannel
                      ? styles.searchScopeBtnActiveComic
                      : styles.searchScopeBtnActiveBook),
                pressed && styles.tactilePressed,
              ]}
            >
              <Text
                style={[
                  styles.searchScopeText,
                  { color: searchScope === 'all' ? solidAccentText : activePalette.muted },
                  searchScope === 'all' && { fontWeight: '700' },
                ]}
              >
                全源聚合
                {` (${isStreamVideoChannel ? activeStreamChannelSources.length : activeChannelSources.length})`}
              </Text>
            </Pressable>
          </View>

          <View
            style={[
              styles.searchInputWrap,
              {
                backgroundColor: isObsidianTheme ? 'rgba(255, 255, 255, 0.06)' : PAPER_SURFACE_SOLID,
                borderColor: activePalette.hairlineStrong,
              },
            ]}
          >
            <SearchIcon size={15} color={activePalette.muted} />
            <TextInput
              value={searchQuery}
              onChangeText={(text) => {
                setSearchQuery(text);
                if (!text.trim()) {
                  clearRemoteSearchResults();
                }
              }}
              onSubmitEditing={() => {
                if (canRunRemoteSearchForCurrentScope) {
                  void handleRemoteSearchSubmit();
                }
              }}
              placeholder={
                isDramaChannel
                  ? searchScope === 'all'
                    ? '搜短剧名 / 题材（全源并发搜索）…'
                    : '搜短剧名 / 题材（支持全库在线检索）…'
                  : isVideoChannel
                    ? searchScope === 'all'
                      ? '搜片名 / 演员 / 频道（全源并发搜片）…'
                      : '搜片名 / 演员 / 频道（支持全库在线检索）…'
                    : isComicChannel
                      ? searchScope === 'all'
                        ? '搜漫画名 / 作者（全源并发检索）…'
                        : hasRemoteSearchTemplate(activeSourceId)
                          ? '搜漫画名 / 作者（支持全库在线检索）…'
                          : '搜已加载漫画名 / 作者…'
                      : searchScope === 'all'
                        ? '搜书名 / 作者（全源聚合检索）…'
                        : hasRemoteSearchTemplate(activeSourceId)
                          ? '搜书名 / 作者（支持全库在线检索）…'
                          : '搜已加载书名 / 作者 / 编号 / 场景…'
              }
              placeholderTextColor={activePalette.subtle}
              autoFocus={Platform.OS === 'web'}
              returnKeyType="search"
              style={[styles.searchInput, { color: activePalette.ink }]}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                onPress={() => {
                  setSearchQuery('');
                  clearRemoteSearchResults();
                }}
                hitSlop={resolveTouchHitSlop(32)}
                accessibilityRole="button"
                accessibilityLabel="清空搜索词"
                style={styles.searchClearBtn}
              >
                <Text style={[styles.searchClearText, { color: activePalette.pine }]}>清空</Text>
              </Pressable>
            ) : null}
          </View>

          {searchQuery.trim().length > 0 && canRunRemoteSearchForCurrentScope ? (
            <Pressable
              onPress={() => void handleRemoteSearchSubmit()}
              disabled={remoteSearching}
              accessibilityRole="button"
              accessibilityLabel={`在线检索：${searchQuery.trim()}`}
              style={({ pressed }) => [
                styles.remoteSearchBar,
                {
                  backgroundColor: activePalette.pineSoft,
                  borderColor: activePalette.pineBorder,
                },
                pressed && styles.tactilePressed,
              ]}
            >
              {remoteSearching ? (
                <ActivityIndicator size="small" color={activePalette.pine} />
              ) : (
                <SearchIcon size={14} color={activePalette.pine} />
              )}
              <Text style={[styles.remoteSearchBarText, { color: activePalette.pine }]} numberOfLines={1}>
                {remoteSearching
                  ? searchScope === 'all'
                    ? isStreamVideoChannel
                      ? `正在全库检索 ${activeStreamChannelSources.length} 个已启用${sourceNoun}…`
                      : isComicChannel
                        ? `正在全源检索 ${activeChannelSources.length} 个已启用漫源…`
                        : `正在全站并发检索 ${activeChannelSources.length} 个已启用书源…`
                    : `正在向「${(isStreamVideoChannel ? resolvedActiveVideoSource?.name : resolvedActiveSource?.name) ?? '当前源'}」在线检索全库…`
                  : searchScope === 'all'
                    ? isStreamVideoChannel
                      ? `重新检索全部 ${activeStreamChannelSources.length} 个${sourceNoun}：“${searchQuery.trim()}”`
                      : isComicChannel
                        ? `全源在线检索 ${activeChannelSources.length} 个漫源：“${searchQuery.trim()}”`
                        : `全站检索 ${activeChannelSources.length} 个已启用书源：“${searchQuery.trim()}”`
                    : isStreamVideoChannel
                      ? `在线检索当前${sourceNoun}全库：“${searchQuery.trim()}”`
                      : `在线检索当前源全库：“${searchQuery.trim()}”`}
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.quickTagsWrap}>
            {(isDramaChannel
              ? DRAMA_SEARCH_QUICK_TAGS
              : isVideoChannel
                ? VIDEO_SEARCH_QUICK_TAGS
                : isComicChannel
                  ? COMIC_SEARCH_QUICK_TAGS
                  : SEARCH_QUICK_TAGS
            ).map((tag) => (
              <Pressable
                key={tag}
                hitSlop={resolveTouchHitSlop(32)}
                onPress={() => {
                  setSearchQuery(tag);
                  if (canRunRemoteSearchForCurrentScope) {
                    void handleRemoteSearchSubmit(tag);
                  }
                }}
                style={({ pressed }) => [
                  styles.quickTagChip,
                  { backgroundColor: activePalette.pineSoft },
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text style={[styles.quickTagText, { color: activePalette.pine }]}>{tag}</Text>
              </Pressable>
            ))}
          </View>

          {isStreamVideoChannel ? (
            searchScope === 'all' ? (
              <>
                {searchQuery.trim().length > 0 ? (
                  <Text style={[styles.searchCountHint, { color: activePalette.subtle }]}>
                    {remoteSearching
                      ? videoCrossSourceTotalHits > 0
                        ? `已找到 ${videoCrossSourceTotalHits} 部（正在继续在线检索其余${sourceNoun}…）`
                        : `正在并发检索 ${activeStreamChannelSources.length} 个${sourceNoun}…`
                      : `跨 ${videoCrossSourceSearchGroups.length} 个${sourceNoun}共找到 ${videoCrossSourceTotalHits} 部${isDramaChannel ? '短剧' : '影片'}${
                          videoCrossRemoteMeta &&
                          videoCrossRemoteMeta.channel === activeChannel &&
                          videoCrossRemoteMeta.query.trim().toLowerCase() === searchQuery.trim().toLowerCase()
                            ? `（已在线检索 ${videoCrossRemoteMeta.searchedCount} 个源${videoCrossRemoteMeta.failedCount > 0 ? `，${videoCrossRemoteMeta.failedCount} 个源未响应` : ''}）`
                            : ''
                        }`}
                  </Text>
                ) : (
                  <Text style={[styles.searchCountHint, { color: activePalette.subtle }]}>
                    {isDramaChannel ? '输入短剧名称或题材，将自动在线检索全部短剧源。' : '输入片名、演员或频道名称，将自动在线检索全部影视源。'}
                  </Text>
                )}

                {videoCrossSourceSearchGroups.length === 0 ? (
                  <View style={styles.searchEmptyBox}>
                    {remoteSearching ? (
                      <ActivityIndicator size="small" color={activePalette.pine} style={{ marginBottom: 8 }} />
                    ) : null}
                    <Text style={[styles.searchEmptyText, { color: activePalette.subtle }]}>
                      {remoteSearching
                        ? `正在在线检索全部 ${activeStreamChannelSources.length} 个${sourceNoun}中的「${searchQuery.trim()}」…`
                        : searchQuery.trim().length > 0
                          ? `全部已启用${sourceNoun}暂未找到「${searchQuery.trim()}」，可换个关键词或点击上方重新检索。`
                          : `暂未加载${sourceNoun}缓存，可直接输入关键词在线全源检索。`}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.crossSourceGroupList}>
                    {videoCrossSourceSearchGroups.map((group) => (
                      <View
                        key={group.sourceId}
                        style={styles.crossSourceGroupBlock}
                      >
                        <View style={styles.crossSourceGroupHeader}>
                          <View
                            style={[
                              styles.crossSourceBadge,
                              {
                                backgroundColor: isObsidianTheme ? activePalette.pineSoft : COMIC_SLATE_SOFT,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.crossSourceBadgeText,
                                { color: isObsidianTheme ? activePalette.pine : COMIC_SLATE },
                              ]}
                              numberOfLines={1}
                            >
                              {group.sourceName}
                            </Text>
                          </View>
                          <Text style={[styles.crossSourceGroupCount, { color: activePalette.subtle }]}>
                            {group.items.length} 条
                          </Text>
                        </View>
                        <View style={styles.searchResultList}>
                          {group.items.map((video) => (
                            <VideoListRow
                              key={`${group.sourceId}-${video.id}`}
                              video={video}
                              sourceBadge={group.sourceName}
                              watchRecord={
                                videoWatchByCompositeKey.get(
                                  `${group.sourceId}::${video.id}`
                                ) ?? null
                              }
                              highlightQuery={searchQuery}
                              onPress={() => {
                                setSearchOpen(false);
                                openVideoDetail(video, group.sourceId);
                              }}
                            />
                          ))}
                        </View>
                      </View>
                    ))}
                  </View>
                )}
              </>
            ) : (
              <>
                {searchQuery.trim().length > 0 ? (
                  <Text style={[styles.searchCountHint, { color: activePalette.subtle }]}>
                    {remoteSearching
                      ? videoCurrentSearchResults.length > 0
                        ? `已先展示 ${videoCurrentSearchResults.length} 部缓存命中，正在在线补充检索全库…`
                        : `正在向「${resolvedActiveVideoSource?.name ?? sourceNoun}」在线检索全库…`
                      : `找到 ${videoCurrentSearchResults.length} 部匹配${isDramaChannel ? '短剧' : '影片'}${
                          videoCurrentRemoteMeta &&
                          videoCurrentRemoteMeta.channel === activeChannel &&
                          videoCurrentRemoteMeta.sourceId === activeVideoSourceId &&
                          videoCurrentRemoteMeta.query.trim().toLowerCase() === searchQuery.trim().toLowerCase()
                            ? videoCurrentRemoteMeta.failed
                              ? '（在线接口暂未响应，已展示已加载缓存）'
                              : '（含在线全库结果）'
                            : ''
                        }`}
                  </Text>
                ) : null}
                {videoCurrentSearchResults.length === 0 ? (
                  <View style={styles.searchEmptyBox}>
                    {remoteSearching ? (
                      <ActivityIndicator size="small" color={INK_GREEN} style={{ marginBottom: 8 }} />
                    ) : null}
                    <Text style={[styles.searchEmptyText, { color: activePalette.subtle }]}>
                      {remoteSearching
                        ? `正在向「${resolvedActiveVideoSource?.name ?? sourceNoun}」在线检索「${searchQuery.trim()}」…`
                        : `当前${sourceNoun}全库暂未找到「${searchQuery.trim()}」，可换关键词或切换「全源聚合」。`}
                    </Text>
                  </View>
                ) : (
                  <View style={styles.searchResultList}>
                    {videoCurrentSearchResults.map((video) => (
                      <VideoListRow
                        key={video.id}
                        video={video}
                        watchRecord={activeVideoWatchById.get(video.id) ?? null}
                        highlightQuery={searchQuery}
                        onPress={() => {
                          setSearchOpen(false);
                          openVideoDetail(video);
                        }}
                      />
                    ))}
                  </View>
                )}
              </>
            )
          ) : searchScope === 'all' ? (
            <>
              {searchQuery.trim().length > 0 ? (
                <Text style={[styles.searchCountHint, { color: activePalette.subtle }]}>
                  {remoteSearching
                    ? crossSourceTotalHits > 0
                      ? `已找到 ${crossSourceTotalHits} ${isComicChannel ? '部' : '本'}，正在继续在线检索其余${isComicChannel ? '漫源' : '书源'}…`
                      : `正在全源检索 ${activeChannelSources.length} 个已启用${isComicChannel ? '漫源' : '书源'}…`
                    : `跨 ${crossSourceSearchGroups.length} 个源共找到 ${crossSourceTotalHits} ${isComicChannel ? '部匹配漫画' : '本匹配书目'}${
                        crossSourceRemoteMeta &&
                        crossSourceRemoteMeta.channel === activeChannel &&
                        crossSourceRemoteMeta.query.trim().toLowerCase() === searchQuery.trim().toLowerCase()
                          ? `（在线全库 ${crossSourceRemoteMeta.remoteSearchedCount} 源${
                              crossSourceRemoteMeta.localOnlyCount > 0
                                ? ` · 目录匹配 ${crossSourceRemoteMeta.localOnlyCount} 源`
                                : ''
                            }${
                              crossSourceRemoteMeta.failedCount > 0
                                ? ` · 未响应 ${crossSourceRemoteMeta.failedCount} 源`
                                : ''
                            }）`
                          : ''
                      }`}
                </Text>
              ) : (
                <Text style={[styles.searchCountHint, { color: activePalette.subtle }]}>
                  已缓存目录快捷预览（输入关键词将自动在线跨源检索）
                </Text>
              )}

              {crossSourceSearchGroups.length === 0 ? (
                <View style={styles.searchEmptyBox}>
                  {remoteSearching ? (
                    <ActivityIndicator size="small" color={INK_GREEN} style={{ marginBottom: 8 }} />
                  ) : null}
                  <Text style={[styles.searchEmptyText, { color: activePalette.subtle }]}>
                    {remoteSearching
                      ? `正在向全部已启用${isComicChannel ? '漫源' : '书源'}在线检索「${searchQuery.trim()}」…`
                      : searchQuery.trim().length > 0
                        ? `全源暂未找到与「${searchQuery.trim()}」相关的${isComicChannel ? '漫画' : '书目'}，可尝试更换关键词或点击上方重新检索。`
                        : `当前频道暂未加载目录缓存，直接输入关键词即可在线跨源检索。`}
                  </Text>
                </View>
              ) : (
                <View style={styles.crossSourceGroupList}>
                  {crossSourceSearchGroups.map((group) => {
                    const groupCatalog =
                      bookSourceCatalogs[group.sourceId]?.catalog ?? null;
                    const groupIsComic =
                      group.mediaKind === 'comic' ||
                      isComicProtocol(groupCatalog?.protocol);
                    return (
                      <View
                        key={group.sourceId}
                        style={styles.crossSourceGroupBlock}
                      >
                        <View style={styles.crossSourceGroupHeader}>
                          <View
                            style={[
                              styles.crossSourceBadge,
                              {
                                backgroundColor:
                                  isObsidianTheme
                                    ? activePalette.pineSoft
                                    : groupIsComic
                                      ? COMIC_SLATE_SOFT
                                      : INK_GREEN_SOFT_SOLID,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.crossSourceBadgeText,
                                {
                                  color:
                                    isObsidianTheme
                                      ? activePalette.pine
                                      : groupIsComic
                                        ? COMIC_SLATE
                                        : INK_GREEN,
                                },
                              ]}
                              numberOfLines={1}
                            >
                              {group.sourceName}
                            </Text>
                          </View>
                          <Text style={[styles.crossSourceGroupCount, { color: activePalette.subtle }]}>{group.items.length} 条</Text>
                        </View>

                        <View style={styles.searchResultList}>
                          {group.items.map((book) => {
                            const coverUri = resolveCoverUri(book, group.sourceId);
                            const coverColor = resolveDimensionCoverColor(
                              book.dimension,
                              book.coverColor
                            );
                            const coverAccent =
                              resolveCoverAccentForColor(coverColor);
                            const importStatus =
                              findBookImportStatusForCatalogBook(
                                book,
                                group.sourceId
                              );
                            const isImportedOriginal = Boolean(
                              importStatus.importedBookId
                            );
                            const itemIsComic =
                              groupIsComic || isComicBookFormat(book.format);
                            const comicMeta = itemIsComic
                              ? toComicBadgeMetaLike(book, groupCatalog)
                              : null;

                            return (
                              <Pressable
                                key={`${group.sourceId}-${book.id}`}
                                {...webCardLiftAttr}
                                onPress={() => {
                                  setSearchOpen(false);
                                  openBookDetail(book, group.sourceId);
                                }}
                                accessibilityRole="button"
                                accessibilityLabel={`查看《${book.title}》，来自 ${group.sourceName}`}
                                style={({ pressed }) => [
                                  styles.searchResultRow,
                                  {
                                    backgroundColor: activePalette.surfaceTranslucent,
                                    borderColor: activePalette.hairline,
                                  },
                                  pressed && styles.tactilePressed,
                                ]}
                              >
                                {itemIsComic ? (
                                  <ComicPosterCover
                                    width={34}
                                    height={50}
                                    coverUri={coverUri}
                                    title={book.title}
                                    coverColor={coverColor}
                                    readingHint={comicMeta?.readingHint}
                                    shelved={isImportedOriginal}
                                    borderRadius={6}
                                    compact
                                  />
                                ) : (
                                  <Dawn3DBookCover
                                    width={34}
                                    height={46}
                                    coverUri={coverUri}
                                    coverColor={coverColor}
                                    coverAccent={coverAccent}
                                    title={book.title}
                                    code={book.code}
                                    angled={false}
                                    showRibbon={false}
                                    shelved={isImportedOriginal}
                                  />
                                )}
                                <View style={styles.searchResultCopy}>
                                  <View style={styles.searchResultTitleRow}>
                                    <Text
                                      {...(itemIsComic ? {} : DAWN_SERIF_WEB_ATTR)}
                                      style={[styles.searchResultTitle, { color: activePalette.ink }]}
                                      numberOfLines={1}
                                    >
                                      {itemIsComic ? '' : '《'}
                                      {renderHighlightedText(
                                        book.title,
                                        searchQuery,
                                        searchHighlightStyle
                                      )}
                                      {itemIsComic ? '' : '》'}
                                    </Text>
                                  </View>
                                  <Text
                                    style={[styles.searchResultMeta, { color: activePalette.muted }]}
                                    numberOfLines={1}
                                  >
                                    {book.author ? (
                                      <>
                                        {renderHighlightedText(
                                          book.author,
                                          searchQuery,
                                          searchHighlightStyle
                                        )}
                                        {' · '}
                                      </>
                                    ) : null}
                                    {itemIsComic && comicMeta
                                      ? [comicMeta.modeLabel, comicMeta.languageLabel, comicMeta.statusLabel]
                                          .filter(Boolean)
                                          .join(' · ')
                                      : DIMENSION_META[book.dimension].label}
                                  </Text>
                                </View>
                                <ChevronIcon size={14} color={activePalette.subtle} />
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </>
          ) : (
            <>
              {searchQuery.trim().length > 0 ? (
                <Text style={[styles.searchCountHint, { color: activePalette.subtle }]}>
                  {remoteSearching
                    ? searchResults.length > 0
                      ? `已先展示 ${searchResults.length} ${isComicChannel ? '部' : '本'}缓存命中，正在在线补充检索…`
                      : `正在向「${resolvedActiveSource?.name ?? '当前源'}」在线检索全库…`
                    : `找到 ${searchResults.length} ${isComicChannel ? '部匹配漫画' : '本匹配书目'}${
                        remoteSearchMeta &&
                        remoteSearchMeta.channel === activeChannel &&
                        remoteSearchMeta.sourceId === activeSourceId &&
                        remoteSearchMeta.query.trim().toLowerCase() === searchQuery.trim().toLowerCase()
                          ? remoteSearchMeta.failed
                            ? '（在线搜索暂未响应，已展示已加载目录）'
                            : '（含在线全库结果）'
                          : !hasRemoteSearchTemplate(activeSourceId)
                            ? '（当前源仅支持检索已加载目录）'
                            : ''
                      }`}
                </Text>
              ) : null}

              {searchResults.length === 0 ? (
                <View style={styles.searchEmptyBox}>
                  {remoteSearching ? (
                    <ActivityIndicator size="small" color={INK_GREEN} style={{ marginBottom: 8 }} />
                  ) : null}
                  <Text style={[styles.searchEmptyText, { color: activePalette.subtle }]}>
                    {remoteSearching
                      ? `正在向「${resolvedActiveSource?.name ?? '当前源'}」在线检索「${searchQuery.trim()}」…`
                      : hasRemoteSearchTemplate(activeSourceId)
                        ? `当前源全库暂未找到与「${searchQuery.trim()}」相关的${isComicChannel ? '漫画' : '书'}，试试其他关键词或切换「全源聚合」。`
                        : `当前源已加载目录中未找到「${searchQuery.trim()}」（该源暂未提供站内搜索接口），建议切换「全源聚合」搜其他在线源。`}
                  </Text>
                </View>
              ) : (
                <View style={styles.searchResultList}>
                  {searchResults.map((book) => {
                    const coverUri = resolveCoverUri(book, activeSourceId ?? undefined);
                    const coverColor = resolveDimensionCoverColor(
                      book.dimension,
                      book.coverColor
                    );
                    const coverAccent = resolveCoverAccentForColor(coverColor);
                    const catLabel =
                      currentSingleSourceCategoryLabelMap.get(book.categoryId) ??
                      DIMENSION_META[book.dimension].label;
                    const importStatus = findBookImportStatusForCatalogBook(
                      book,
                      activeSourceId
                    );
                    const isImportedOriginal = Boolean(
                      importStatus.importedBookId
                    );
                    const itemIsComic =
                      isComicChannel || isComicBookFormat(book.format);
                    const comicMeta = itemIsComic
                      ? toComicBadgeMetaLike(book, currentSingleSourceCatalog)
                      : null;
                    const topScenario = !itemIsComic
                      ? (primaryScenarioByBookId.get(book.id) ?? null)
                      : null;

                    return (
                      <Pressable
                        key={book.id}
                        {...webCardLiftAttr}
                        onPress={() => {
                          setSearchOpen(false);
                          openBookDetail(book, activeSourceId);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`查看《${book.title}》`}
                        style={({ pressed }) => [
                          styles.searchResultRow,
                          {
                            backgroundColor: activePalette.surfaceTranslucent,
                            borderColor: activePalette.hairline,
                          },
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        {itemIsComic ? (
                          <ComicPosterCover
                            width={34}
                            height={50}
                            coverUri={coverUri}
                            title={book.title}
                            coverColor={coverColor}
                            readingHint={comicMeta?.readingHint}
                            shelved={isImportedOriginal}
                            borderRadius={6}
                            compact
                          />
                        ) : (
                          <Dawn3DBookCover
                            width={34}
                            height={46}
                            coverUri={coverUri}
                            coverColor={coverColor}
                            coverAccent={coverAccent}
                            title={book.title}
                            code={book.code}
                            angled={false}
                            showRibbon={false}
                            shelved={isImportedOriginal}
                          />
                        )}
                        <View style={styles.searchResultCopy}>
                          <View style={styles.searchResultTitleRow}>
                            <Text
                              {...(itemIsComic ? {} : DAWN_SERIF_WEB_ATTR)}
                              style={[styles.searchResultTitle, { color: activePalette.ink }]}
                              numberOfLines={1}
                            >
                              {itemIsComic ? '' : '《'}
                              {renderHighlightedText(
                                book.title,
                                searchQuery,
                                searchHighlightStyle
                              )}
                              {itemIsComic ? '' : '》'}
                            </Text>
                          </View>
                          <Text style={[styles.searchResultMeta, { color: activePalette.muted }]} numberOfLines={1}>
                            {book.author ? (
                              <>
                                {renderHighlightedText(
                                  book.author,
                                  searchQuery,
                                  searchHighlightStyle
                                )}
                                {' · '}
                              </>
                            ) : null}
                            {itemIsComic && comicMeta
                              ? [comicMeta.modeLabel, comicMeta.languageLabel, comicMeta.statusLabel]
                                  .filter(Boolean)
                                  .join(' · ')
                              : `${catLabel}${topScenario ? ` · 练：${topScenario.tag}` : ''}`}
                          </Text>
                        </View>
                        <ChevronIcon size={14} color={activePalette.subtle} />
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </>
          )}
        </View>
      </SheetModal>

      {/* 选书 / 漫画详情 Sheet（图书保留 3D 精装封 + 对话双入口；漫画升级海报封面 + 话数预览 + 一键追漫） */}
      <SheetModal
        visible={selectedBook !== null}
        onClose={closeBookDetail}
        title={isSelectedComic ? '漫画详情' : '图书详情'}
      >
        {selectedBook ? (
          <View style={styles.detailBody}>
            {/* 顶部左封面（图书 3D 精装 / 漫画纯海报）+ 右侧标题、作者、标签 */}
            <View
              style={[
                styles.detailHeroCard,
                {
                  backgroundColor: activePalette.surfaceTranslucent,
                  borderColor: activePalette.hairline,
                },
                storeGlassCardShadow,
              ]}
            >
              {Platform.OS === 'web' ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      backgroundImage: `radial-gradient(ellipse 90% 100% at 18% 12%, ${hexToRgba(selectedBookCoverColor, isObsidianTheme ? 0.20 : 0.14)}, transparent 72%)`,
                    } as unknown as ViewStyle,
                  ]}
                />
              ) : null}
              <View style={styles.detailHeroRow}>
                <View style={styles.detailCoverCol}>
                  {isSelectedComic ? (
                    <ComicPosterCover
                      width={isCompact ? 76 : 90}
                      height={isCompact ? 114 : 135}
                      coverUri={selectedBookCoverUri}
                      title={selectedBook.title}
                      coverColor={selectedBookCoverColor}
                      modeLabel={selectedComicMeta?.modeLabel}
                      languageLabel={selectedComicMeta?.languageLabel}
                      readingHint={selectedComicMeta?.readingHint ?? undefined}
                      shelved={Boolean(selectedBookImportedId)}
                      showStatusBadge={false}
                      borderRadius={12}
                    />
                  ) : (
                    <Dawn3DBookCover
                      width={isCompact ? 70 : 83}
                      height={isCompact ? 100 : 118}
                      coverUri={selectedBookCoverUri}
                      coverColor={selectedBookCoverColor}
                      coverAccent={selectedBookCoverAccent}
                      title={selectedBook.title}
                      code={selectedBook.code}
                      angled
                      showRibbon
                      showFloorShadow
                      shelved={Boolean(selectedBookImportedId)}
                    />
                  )}

                  {selectedBookCanRetryPrivateCover ? (
                    <Pressable
                      onPress={() => void handleRetryPrivateCover()}
                      hitSlop={resolveTouchHitSlop(32)}
                      disabled={retryingPrivateCover}
                      accessibilityRole="button"
                      accessibilityLabel="重试加载私有源封面"
                      style={({ pressed }) => [
                        styles.retryCoverBtn,
                        {
                          backgroundColor: activePalette.pineSoft,
                          borderColor: activePalette.pineBorder,
                        },
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      {retryingPrivateCover ? (
                        <ActivityIndicator size="small" color={activePalette.pine} />
                      ) : (
                        <RefreshIcon size={12} color={activePalette.pine} />
                      )}
                      <Text style={[styles.retryCoverBtnText, { color: activePalette.pine }]} numberOfLines={1}>
                        {retryingPrivateCover ? '加载中…' : '重试封面'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.detailHeroInfo}>
                  <Text
                    {...(isSelectedComic ? {} : DAWN_SERIF_WEB_ATTR)}
                    style={[styles.detailBookTitle, { color: activePalette.ink }]}
                    numberOfLines={2}
                  >
                    {isSelectedComic
                      ? selectedBook.title
                      : `《${selectedBook.title}》`}
                  </Text>
                  <Text style={[styles.detailBookAuthor, { color: activePalette.muted }]} numberOfLines={1}>
                    {selectedBook.author ? `${selectedBook.author} · ` : ''}
                    {categoryLabelMap.get(selectedBook.categoryId) ??
                      DIMENSION_META[selectedBook.dimension].label}
                    {selectedBook.year ? ` · ${selectedBook.year}` : ''}
                  </Text>

                  <View style={styles.detailBadgeRow}>
                    {isSelectedComic && selectedComicMeta ? (
                      <>
                        <View
                          style={[
                            styles.detailComicModeChip,
                            isObsidianTheme && { backgroundColor: activePalette.pineSoft },
                          ]}
                        >
                          <Text
                            style={[
                              styles.detailComicModeChipText,
                              isObsidianTheme && { color: activePalette.pine },
                            ]}
                          >
                            {selectedComicMeta.modeLabel}
                          </Text>
                        </View>
                        {selectedComicMeta.languageLabel ? (
                          <View style={[styles.detailMetaChip, { backgroundColor: activePalette.surfaceSubtle }]}>
                            <Text style={[styles.detailMetaChipText, { color: activePalette.muted }]}>
                              {selectedComicMeta.languageLabel}
                            </Text>
                          </View>
                        ) : null}
                        <View style={[styles.detailMetaChip, { backgroundColor: activePalette.surfaceSubtle }]}>
                          <Text style={[styles.detailMetaChipText, { color: activePalette.muted }]}>
                            {comicPreviewTotalCount > 0
                              ? `共 ${comicPreviewTotalCount} 话`
                              : selectedComicMeta.statusLabel}
                          </Text>
                        </View>
                      </>
                    ) : selectedBook.sizeBytes > 0 ||
                      (typeof selectedBook.chapterCount === 'number' &&
                        selectedBook.chapterCount > 0) ? (
                      <View style={[styles.detailMetaChip, { backgroundColor: activePalette.surfaceSubtle }]}>
                        <Text style={[styles.detailMetaChipText, { color: activePalette.muted }]}>
                          {typeof selectedBook.chapterCount === 'number' &&
                          selectedBook.chapterCount > 0
                            ? `${selectedBook.chapterCount} 章${selectedBook.sizeBytes > 0 ? ' · ' : ''}`
                            : ''}
                          {selectedBook.sizeBytes > 0
                            ? formatFileSize(selectedBook.sizeBytes)
                            : ''}
                        </Text>
                      </View>
                    ) : null}

                    <View
                      style={[
                        styles.detailStatusChip,
                        (selectedBookImportedId || (isSelectedOnlineComicFollowed && !selectedComicHasNoReadableChapters))
                          ? { backgroundColor: activePalette.pineSoft }
                          : { backgroundColor: activePalette.warmSoft },
                      ]}
                    >
                      <Text
                        style={[
                          styles.detailStatusChipText,
                          (selectedBookImportedId || (isSelectedOnlineComicFollowed && !selectedComicHasNoReadableChapters))
                            ? { color: activePalette.pine }
                            : { color: isObsidianTheme ? activePalette.warm : '#B95419' },
                        ]}
                      >
                        {isSelectedOnlineComic
                          ? selectedComicHasNoReadableChapters
                            ? '暂无可读章节'
                            : isSelectedOnlineComicFollowed
                              ? '已追漫'
                              : '在线漫画'
                          : selectedBookImportedId
                            ? isSelectedComic
                              ? '已追更'
                              : '已在书架'
                            : selectedBookHasPersonalConflict
                              ? '有同名笔记'
                              : selectedBook.format === 'cbz'
                                ? '漫画 CBZ'
                                : `云端 ${selectedBook.format.toUpperCase()}`}
                      </Text>
                    </View>

                    {selectedBookSource ? (
                      <View style={[styles.detailSourceChip, { backgroundColor: activePalette.pineSoft }]}>
                        <Text
                          style={[styles.detailSourceChipText, { color: activePalette.pine }]}
                          numberOfLines={1}
                        >
                          {selectedBookSource.name}
                          {selectedBookCatalog?.protocol === 'opds_1_2'
                            ? ' · OPDS'
                            : selectedBookCatalog?.protocol === 'opds_2_0'
                              ? ' · OPDS 2.0'
                              : selectedBookCatalog?.protocol === 'mangadex_v5'
                                ? ' · MangaDex'
                                : selectedBookCatalog?.protocol === 'peppercarrot_json'
                                  ? ' · 开源全彩漫'
                                  : selectedBookCatalog?.protocol === 'comic_rss'
                                    ? ' · RSS 漫'
                                    : ''}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {isSelectedChapterLimitedNovel ? (
                    <Text style={[styles.detailLimitedImportHint, { color: activePalette.muted }]}>
                      {mainlandNovelImportHint}。
                    </Text>
                  ) : null}

                  {!isSelectedComic && !selectedBookImportedId ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="加入书架"
                      accessibilityHint={mainlandNovelImportHint}
                      hitSlop={resolveTouchHitSlop(36)}
                      disabled={
                        addingToShelf ||
                        startingDialogue ||
                        usingPersonalNote ||
                        upgradingStructure
                      }
                      onPress={() => void handleAddSelectedBookToShelf()}
                      style={({ pressed }) => [
                        styles.addToShelf,
                        { backgroundColor: activePalette.pineSoft },
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text style={[styles.addLabel, { color: activePalette.pine }]}>
                        {addingToShelf ? '正在下载…' : '＋ 加入书架'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>

              {selectedBook.description ? (
                <View style={[styles.detailDescBlock, { borderTopColor: activePalette.hairline }]}>
                  <View style={styles.detailDescHeaderRow}>
                    <Text style={[styles.detailDescLabel, { color: activePalette.subtle }]}>内容简介</Text>
                    {selectedBook.description.length > 90 ? (
                      <Pressable
                        onPress={() =>
                          setDetailDescExpanded((prev) => !prev)
                        }
                        accessibilityRole="button"
                        accessibilityState={{ expanded: detailDescExpanded }}
                        hitSlop={resolveTouchHitSlop(28)}
                      >
                        <Text style={[styles.detailDescToggle, { color: activePalette.pine }]}>
                          {detailDescExpanded ? '收起' : '展开全文'}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <Text
                    style={[styles.detailDesc, { color: activePalette.muted }]}
                    numberOfLines={detailDescExpanded ? undefined : 3}
                  >
                    {selectedBook.description}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* 同名自建笔记与书城原书双入口（绝不遮蔽书城原书下载） */}
            {!isSelectedComic &&
            selectedBookHasPersonalConflict &&
            selectedBookStatus?.matchedPersonalBookId ? (
              <View
                style={[
                  styles.personalConflictCard,
                  {
                    backgroundColor: activePalette.warmSoft,
                    borderColor: activePalette.warmBorder,
                  },
                ]}
              >
                <View style={styles.personalConflictCopy}>
                  <Text style={[styles.personalConflictTitle, isObsidianTheme && { color: '#FFD2B3' }]}>
                    书架已有同名自建笔记《
                    {selectedBookPersonalNoteItem?.title || selectedBook.title}》
                  </Text>
                  <Text style={[styles.personalConflictDesc, isObsidianTheme && { color: activePalette.muted }]}>
                    自建笔记与书城完整原书互相独立，下载书城原书不会覆盖你的笔记，也可直接切去使用你的同名笔记。
                  </Text>
                </View>
                <View style={styles.personalConflictActions}>
                  <SecondaryButton
                    label={
                      usingPersonalNote ? '正在切换…' : '使用我的同名笔记 ›'
                    }
                    fullWidth={false}
                    style={styles.personalConflictBtn}
                    loading={usingPersonalNote}
                    disabled={
                      addingToShelf || startingDialogue || upgradingStructure
                    }
                    onPress={() => {
                      const personalId =
                        selectedBookStatus.matchedPersonalBookId;
                      if (personalId) {
                        void handleUseMatchedPersonalNote(personalId);
                      }
                    }}
                  />
                  <Pressable
                    onPress={() => {
                      const personalId =
                        selectedBookStatus.matchedPersonalBookId;
                      if (personalId) {
                        handleOpenBookReader(personalId);
                      }
                    }}
                    hitSlop={resolveTouchHitSlop(32)}
                    disabled={
                      addingToShelf ||
                      startingDialogue ||
                      usingPersonalNote ||
                      upgradingStructure
                    }
                    accessibilityRole="button"
                    accessibilityLabel="阅读我的同名笔记"
                    style={({ pressed }) => [
                      styles.personalConflictLinkBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={[styles.personalConflictLinkText, { color: activePalette.warm }]}>
                      去阅读笔记 ›
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {/* 推荐实战场景 / 默认先练章节卡（仅图书显示） */}
            {!isSelectedComic && selectedBookFirstPractice ? (
              <View
                style={[
                  styles.detailFirstPracticeCard,
                  {
                    backgroundColor: activePalette.pineSoftTint,
                    borderColor: activePalette.pineBorder,
                  },
                ]}
              >
                <View style={styles.detailFirstPracticeHeader}>
                  <SparkIcon size={12} color={activePalette.pine} />
                  <Text style={[styles.detailFirstPracticeEyebrow, { color: activePalette.pine }]}>
                    {selectedBookFirstPractice.eyebrow}
                    {selectedBookScenarios[0]
                      ? ` · ${selectedBookScenarios[0].tag}`
                      : ''}
                  </Text>
                </View>
                <Text
                  {...DAWN_SERIF_WEB_ATTR}
                  style={[styles.detailFirstPracticeHeading, { color: activePalette.ink }]}
                  numberOfLines={2}
                >
                  {selectedBookScenarios[0]
                    ? `“${selectedBookScenarios[0].promptLine1}${selectedBookScenarios[0].promptLine2}”`
                    : selectedBookFirstPractice.heading}
                </Text>
                <Text
                  style={[styles.detailFirstPracticeMethod, { color: activePalette.muted }]}
                  numberOfLines={2}
                >
                  {selectedBookFirstPractice.methodLine}
                </Text>
              </View>
            ) : null}

            {/* 4 阶段下载与校验进度条（仅在操作中或结果态出现） */}
            {showDetailStageBar ? (
              <InlineDownloadStageBar
                stage={
                  detailError
                    ? 'error'
                    : detailReadyBookId
                      ? 'ready'
                      : bookSourceDownloadStage === 'idle'
                        ? 'downloading'
                        : bookSourceDownloadStage
                }
                ratio={bookDownloadProgress?.ratio}
                loadedBytes={bookDownloadProgress?.loadedBytes}
                totalBytes={bookDownloadProgress?.totalBytes}
                format={bookDownloadProgress?.format ?? selectedBook?.format}
                unit={bookDownloadProgress?.unit}
              />
            ) : null}

            {/* 主操作按钮行：在线漫画 = 零下载秒开「开始阅读 / 继续阅读」+ 0ms「＋ 追漫 / 已追漫」；本地 CBZ = 入架阅读；图书 = 「用这本对话」+「去阅读 / 开始阅读」 */}
            {isSelectedOnlineComic ? (
              <View style={styles.detailActionsRow}>
                <Pressable
                  disabled={selectedComicHasNoReadableChapters}
                  accessibilityState={{ disabled: selectedComicHasNoReadableChapters }}
                  onPress={() =>
                    openOnlineComicReader(
                      selectedBook,
                      selectedBookEffectiveSourceId,
                      { chapterPreview: comicPreview ?? undefined }
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedComicHasNoReadableChapters
                      ? '暂无可读章节'
                      : selectedOnlineComicRecord
                        ? `继续在线阅读《${selectedBook.title}》`
                        : `开始在线阅读《${selectedBook.title}》`
                  }
                  style={({ pressed }) => [
                    styles.detailPrimaryPillBtn,
                    isObsidianTheme
                      ? { backgroundColor: activePalette.pine }
                      : styles.detailPrimaryPillBtnComic,
                    selectedComicHasNoReadableChapters && styles.detailUnavailableComicAction,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <BookIcon size={15} color={solidAccentText} />
                  <Text style={[styles.detailPrimaryPillText, { color: solidAccentText }]} numberOfLines={1}>
                    {selectedComicHasNoReadableChapters
                      ? '暂无可读章节'
                      : selectedOnlineComicRecord && (selectedOnlineComicRecord.chapterId || selectedOnlineComicRecord.pageIndex > 0)
                        ? `继续阅读 · 第${selectedOnlineComicRecord.chapterIndex + 1}话`
                        : '开始阅读'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() =>
                    handleToggleOnlineComicFollow(
                      selectedBook,
                      selectedBookEffectiveSourceId
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    isSelectedOnlineComicFollowed ? '取消追漫' : '追漫'
                  }
                  style={({ pressed }) => [
                    styles.detailSecondaryPillBtn,
                    {
                      backgroundColor: isSelectedOnlineComicFollowed
                        ? activePalette.pineSoft
                        : isObsidianTheme
                          ? 'rgba(255, 255, 255, 0.08)'
                          : 'rgba(0, 0, 0, 0.055)',
                    },
                    pressed && styles.tactilePressed,
                  ]}
                >
                  {isSelectedOnlineComicFollowed ? (
                    <CheckIcon size={13} color={activePalette.pine} strokeWidth={2.6} />
                  ) : (
                    <PlusIcon size={14} color={activePalette.ink} strokeWidth={2.2} />
                  )}
                  <Text
                    style={[
                      styles.detailSecondaryPillText,
                      {
                        color: isSelectedOnlineComicFollowed
                          ? activePalette.pine
                          : activePalette.ink,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {isSelectedOnlineComicFollowed ? '已追漫' : '＋ 追漫'}
                  </Text>
                </Pressable>
              </View>
            ) : isSelectedComic ? (
              <View style={styles.detailActionsRow}>
                <Pressable
                  onPress={() => void handleAddSelectedBookToShelf(true)}
                  disabled={
                    addingToShelf ||
                    startingDialogue ||
                    usingPersonalNote ||
                    upgradingStructure
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedBookImportedId
                      ? `继续阅读《${selectedBook.title}》`
                      : `开始阅读《${selectedBook.title}》`
                  }
                  style={({ pressed }) => [
                    styles.detailPrimaryPillBtn,
                    isObsidianTheme
                      ? { backgroundColor: activePalette.pine }
                      : styles.detailPrimaryPillBtnComic,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  {addingToShelf ? (
                    <ActivityIndicator size="small" color={solidAccentText} />
                  ) : (
                    <BookIcon size={15} color={solidAccentText} />
                  )}
                  <Text style={[styles.detailPrimaryPillText, { color: solidAccentText }]} numberOfLines={1}>
                    {addingToShelf ? '正在下载…' : selectedBookImportedId ? '去阅读' : '开始阅读'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void handleAddSelectedBookToShelf(false)}
                  disabled={
                    addingToShelf ||
                    startingDialogue ||
                    usingPersonalNote ||
                    upgradingStructure
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedBookImportedId ? '已在追漫架，点击阅读' : '加入追漫架'
                  }
                  style={({ pressed }) => [
                    styles.detailSecondaryPillBtn,
                    {
                      backgroundColor: selectedBookImportedId
                        ? activePalette.pineSoft
                        : isObsidianTheme
                          ? 'rgba(255, 255, 255, 0.08)'
                          : 'rgba(0, 0, 0, 0.055)',
                    },
                    pressed && styles.tactilePressed,
                  ]}
                >
                  {selectedBookImportedId ? (
                    <Animated.View
                      style={{ transform: [{ scale: shelfAddedCheckScale }] }}
                    >
                      <CheckIcon size={13} color={activePalette.pine} strokeWidth={2.6} />
                    </Animated.View>
                  ) : (
                    <PlusIcon size={14} color={activePalette.ink} strokeWidth={2.2} />
                  )}
                  <Text
                    style={[
                      styles.detailSecondaryPillText,
                      {
                        color: selectedBookImportedId
                          ? activePalette.pine
                          : activePalette.ink,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {selectedBookImportedId ? '已追更' : '加入追漫架'}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.detailActionsRow}>
                <Pressable
                  onPress={() =>
                    void handleStartDialogueWithBook(
                      selectedBook,
                      selectedBookScenarios[0] ?? null
                    )
                  }
                  disabled={
                    addingToShelf ||
                    startingDialogue ||
                    usingPersonalNote ||
                    upgradingStructure
                  }
                  accessibilityRole="button"
                  accessibilityLabel={`用《${selectedBook.title}》对话`}
                  accessibilityHint={selectedBookImportedId ? undefined : mainlandNovelImportHint}
                  style={({ pressed }) => [
                    styles.detailPrimaryPillBtn,
                    { backgroundColor: activePalette.pine },
                    pressed && styles.tactilePressed,
                    (addingToShelf || usingPersonalNote || upgradingStructure) && {
                      opacity: 0.55,
                    },
                  ]}
                >
                  {startingDialogue ? (
                    <ActivityIndicator size="small" color={solidAccentText} />
                  ) : (
                    <MicIcon size={14} color={solidAccentText} />
                  )}
                  <Text style={[styles.detailPrimaryPillText, { color: solidAccentText }]} numberOfLines={1}>
                    {startingDialogue ? '准备中…' : '用这本对话'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void handleAddSelectedBookToShelf(true)}
                  disabled={
                    addingToShelf ||
                    startingDialogue ||
                    usingPersonalNote ||
                    upgradingStructure
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedBookImportedId ? '已在书架，去阅读' : '下载并开始阅读'
                  }
                  accessibilityHint={selectedBookImportedId ? undefined : mainlandNovelImportHint}
                  style={({ pressed }) => [
                    styles.detailSecondaryPillBtn,
                    {
                      backgroundColor: selectedBookImportedId
                        ? activePalette.pineSoft
                        : isObsidianTheme
                          ? 'rgba(255, 255, 255, 0.08)'
                          : 'rgba(0, 0, 0, 0.055)',
                    },
                    pressed && styles.tactilePressed,
                    (startingDialogue || usingPersonalNote || upgradingStructure) && {
                      opacity: 0.55,
                    },
                  ]}
                >
                  {addingToShelf ? (
                    <ActivityIndicator size="small" color={activePalette.pine} />
                  ) : detailReadyBookId ? (
                    <Animated.View
                      style={{ transform: [{ scale: shelfAddedCheckScale }] }}
                    >
                      <CheckIcon size={13} color={activePalette.pine} strokeWidth={2.6} />
                    </Animated.View>
                  ) : (
                    <BookIcon size={16} color={activePalette.pine} />
                  )}
                  <Text
                    style={[
                      styles.detailSecondaryPillText,
                      {
                        color: selectedBookImportedId
                          ? activePalette.pine
                          : activePalette.ink,
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {addingToShelf
                      ? '下载中…'
                      : selectedBookImportedId
                        ? '去阅读'
                        : '开始阅读'}
                  </Text>
                </Pressable>
              </View>
            )}

            {/* 失败明确提示，支持直接重试 */}
            {detailError ? (
              <View
                style={[
                  styles.detailErrorBox,
                  isObsidianTheme && {
                    backgroundColor: 'rgba(220, 76, 62, 0.16)',
                    borderColor: 'rgba(255, 118, 102, 0.34)',
                  },
                ]}
                accessibilityRole="alert"
              >
                <Text style={[styles.detailErrorText, isObsidianTheme && { color: '#FF9A8B' }]}>
                  {detailError}
                </Text>
              </View>
            ) : null}

            {selectedBookSource && !selectedComicHasNoReadableChapters ? (
              <SourcePreviewCard
                key={selectedPreviewKey}
                comic={isSelectedComic}
                previewHint={isSelectedMainlandNovel
                  ? `最多试读 ${MAINLAND_NOVEL_PREVIEW_CHAPTER_LIMIT} 个免费章节。`
                  : undefined}
                load={loadSelectedSourcePreview}
              />
            ) : null}

            {isSelectedOnlineComic ? (
              <ComicChapterPreviewList
                key={`${selectedBookSource?.id ?? ''}:${selectedBook.id}`}
                chapters={comicPreview?.chapters ?? []}
                loading={comicPreviewLoading}
                error={comicPreviewError}
                note={comicPreview?.note}
                hasMore={comicPreview?.hasMoreChapters}
                loadingMore={comicPreviewLoadingMore}
                loadMoreError={comicPreviewLoadMoreError}
                onLoadMore={() => void handleLoadMoreComicPreview()}
                onSelectChapter={handleSelectComicChapter}
                onRetry={() => {
                  comicPreviewRetryTarget.current = selectedPreviewKey;
                  setComicPreviewRetryKey((prev) => prev + 1);
                }}
              />
            ) : null}

            {/* 旧版 v5.0 目录结构升级提示（仅已入架图书检查） */}
            {!isSelectedComic && selectedBookUpgradeHint?.needsUpgrade ? (
              <View
                style={[
                  styles.structureUpgradeCard,
                  {
                    backgroundColor: activePalette.surfaceSubtle,
                    borderColor: activePalette.hairlineStrong,
                  },
                ]}
              >
                <Text style={[styles.structureUpgradeText, { color: activePalette.muted }]}>
                  检测到旧版目录结构（当前 {selectedBookUpgradeHint.existingSections}{' '}
                  节
                  {selectedBookUpgradeHint.catalogChapters > 0
                    ? ` / 原书目录 ${selectedBookUpgradeHint.catalogChapters} 章`
                    : ''}
                  ）。更新目录结构时将优先按章节精确匹配，无法定位的旧书签/已读会回迁合并到正文首节，并保留原有批注与隐私设置。
                </Text>
                <Pressable
                  onPress={() => void handleUpgradeSelectedBookStructure()}
                  hitSlop={resolveTouchHitSlop(36)}
                  disabled={
                    upgradingStructure ||
                    addingToShelf ||
                    startingDialogue ||
                    usingPersonalNote
                  }
                  accessibilityRole="button"
                  accessibilityLabel="更新目录结构（保留阅读记录）"
                  style={({ pressed }) => [
                    styles.structureUpgradeBtn,
                    {
                      backgroundColor: activePalette.pineSoft,
                      borderColor: activePalette.pineBorder,
                    },
                    pressed && styles.tactilePressed,
                    upgradingStructure && styles.structureUpgradeBtnBusy,
                  ]}
                >
                  {upgradingStructure ? (
                    <ActivityIndicator size="small" color={activePalette.pine} />
                  ) : (
                    <RefreshIcon size={13} color={activePalette.pine} />
                  )}
                  <Text style={[styles.structureUpgradeBtnText, { color: activePalette.pine }]}>
                    {upgradingStructure
                      ? '正在更新目录结构…'
                      : '更新目录结构（保留阅读记录）'}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {/* 目录升级结果反馈 */}
            {upgradeFeedback ? (
              <View
                style={[
                  styles.upgradeFeedbackBox,
                  upgradeFeedback.ok
                    ? { backgroundColor: activePalette.pineSoft, borderColor: activePalette.pineBorder }
                    : isObsidianTheme
                      ? { backgroundColor: 'rgba(220, 76, 62, 0.16)', borderColor: 'rgba(255, 118, 102, 0.34)' }
                      : styles.upgradeFeedbackError,
                ]}
                accessibilityRole="alert"
              >
                <Text
                  style={[
                    styles.upgradeFeedbackText,
                    upgradeFeedback.ok
                      ? { color: activePalette.pine }
                      : { color: isObsidianTheme ? '#FF9A8B' : colors.status.danger },
                  ]}
                >
                  {upgradeFeedback.message}
                </Text>
              </View>
            ) : null}

            {/* 中部：「可以这样练」具体情景（仅图书显示） */}
            {!isSelectedComic && selectedBookScenarios.length > 0 ? (
              <View style={styles.detailPracticeBlock}>
                <Text {...DAWN_SERIF_WEB_ATTR} style={[styles.detailSectionTitle, { color: activePalette.ink }]}>
                  可以这样练
                </Text>
                <View style={styles.detailScenarioList}>
                  {selectedBookScenarios.map((sc) => (
                    <Pressable
                      key={sc.id}
                      {...webCardLiftAttr}
                      disabled={
                        startingDialogue ||
                        addingToShelf ||
                        usingPersonalNote ||
                        upgradingStructure
                      }
                      onPress={() =>
                        void handleStartDialogueWithBook(selectedBook, sc)
                      }
                      accessibilityRole="button"
                      accessibilityLabel={`用情景「${sc.tag}」开启对话`}
                      style={({ pressed }) => [
                        styles.detailScenarioCard,
                        {
                          backgroundColor: activePalette.surfaceTranslucent,
                          borderColor: activePalette.hairline,
                        },
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <View style={styles.detailScenarioCopy}>
                        <Text
                          style={[styles.detailScenarioTag, { color: activePalette.pine }]}
                          numberOfLines={1}
                        >
                          {sc.tag} · 面对{sc.role}
                        </Text>
                        <Text
                          {...DAWN_SERIF_WEB_ATTR}
                          style={[styles.detailScenarioPrompt, { color: activePalette.ink }]}
                          numberOfLines={2}
                        >
                          “{sc.promptLine1}
                          {sc.promptLine2}”
                        </Text>
                      </View>
                      <ChevronIcon size={14} color={activePalette.pine} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {/* 底部极低调折叠区：技术信息（编号、年份、章节数、格式大小、SHA-256） */}
            <View style={[styles.techCollapseWrap, { borderTopColor: activePalette.hairline }]}>
              <Pressable
                onPress={() => setDetailTechExpanded((prev) => !prev)}
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityState={{ expanded: detailTechExpanded }}
                style={styles.techCollapseHead}
              >
                <Text style={[styles.techCollapseLabel, { color: activePalette.subtle }]}>
                  {isSelectedComic ? '漫画信息与来源' : '图书信息与校验'}
                </Text>
                <Text style={[styles.techCollapseToggle, { color: activePalette.muted }]}>
                  {detailTechExpanded ? '收起' : '展开'}
                </Text>
              </Pressable>

              {detailTechExpanded ? (
                <View style={[styles.techMetaGrid, { backgroundColor: activePalette.surfaceSubtle }]}>
                  {selectedBookSource ? (
                    <Text style={[styles.techMetaLine, { color: activePalette.muted }]}>
                      所属来源：{selectedBookSource.name}
                      {selectedBookCatalog?.protocol === 'opds_1_2'
                        ? '（OPDS 1.2）'
                        : selectedBookCatalog?.protocol === 'opds_2_0'
                          ? '（OPDS 2.0）'
                          : selectedBookCatalog?.protocol === 'mangadex_v5'
                            ? '（MangaDex API v5 漫画源）'
                            : selectedBookCatalog?.protocol === 'peppercarrot_json'
                              ? '（Pepper&Carrot 开源全彩漫）'
                              : selectedBookCatalog?.protocol === 'comic_rss'
                                ? '（RSS / Atom 条漫源）'
                                : isMainlandComicProtocol(selectedBookCatalog?.protocol) || selectedBookCatalog?.protocol === 'manhuaku_html'
                                  ? '（站内直读）'
                                  : '（晴语目录协议）'}
                    </Text>
                  ) : null}
                  <Text style={[styles.techMetaLine, { color: activePalette.muted }]}>
                    作品编号：{selectedBook.code || selectedBook.id}
                  </Text>
                  {selectedBook.year ? (
                    <Text style={[styles.techMetaLine, { color: activePalette.muted }]}>
                      出版年份：{selectedBook.year}
                    </Text>
                  ) : null}
                  {typeof selectedBook.chapterCount === 'number' &&
                  selectedBook.chapterCount > 0 ? (
                    <Text style={[styles.techMetaLine, { color: activePalette.muted }]}>
                      章节结构：约 {selectedBook.chapterCount}{' '}
                      {isSelectedComic ? '话' : '章'}
                    </Text>
                  ) : null}
                  <Text style={[styles.techMetaLine, { color: activePalette.muted }]}>
                    文件格式：{selectedBook.format.toUpperCase()}
                    {selectedBook.sizeBytes > 0
                      ? ` · ${formatFileSize(selectedBook.sizeBytes)}`
                      : isSelectedComic
                        ? ' · 在线流式加载'
                        : ' · 下载时获取大小'}
                  </Text>
                  {!isSelectedComic ? (
                    <Text style={[styles.techMetaLine, { color: activePalette.muted }]}>
                      完整性校验：
                      {selectedBook.sha256
                        ? `已启用 SHA-256（${selectedBook.sha256.slice(0, 12)}…）`
                        : '目录未附带 SHA-256 摘要（下载后自动校验文件头）'}
                    </Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
      </SheetModal>

      {/* 零下载即时流式在线漫画阅读器 Modal */}
      <OnlineComicReader
        visible={onlineComicSession !== null}
        book={onlineComicSession?.book ?? null}
        source={
          onlineComicSession
            ? (bookSources.find((s) => s.id === onlineComicSession.sourceId) ??
                null)
            : null
        }
        catalog={
          onlineComicSession
            ? (bookSourceCatalogs[onlineComicSession.sourceId]?.catalog ?? null)
            : null
        }
        initialChapterIndex={onlineComicSession?.initialChapterIndex ?? 0}
        initialChapterId={onlineComicSession?.initialChapterId}
        initialChapterPreview={onlineComicSession?.initialChapterPreview}
        initialPageIndex={onlineComicSession?.initialPageIndex ?? 0}
        followed={
          onlineComicSession
            ? Boolean(
                comicWatchByCompositeKey.get(
                  `${onlineComicSession.sourceId}::${onlineComicSession.book.id}`
                )?.followed
              )
            : false
        }
        onToggleFollow={
          onlineComicSession
            ? () =>
                handleToggleOnlineComicFollow(
                  onlineComicSession.book,
                  onlineComicSession.sourceId
                )
            : undefined
        }
        onSaveProgress={handleSaveOnlineComicProgress}
        onClose={() => setOnlineComicSession(null)}
      />

      {/* 短剧专用：抖音/红果风格全屏沉浸竖屏播放器；影视继续使用 16:9 剧院播放器 */}
      {(() => {
        const activeModalSourceId = selectedVideoSourceIdModal ?? activeVideoSourceId;
        const isSelectedVideoDrama = Boolean(
          selectedVideo &&
            (dramaChannelSources.some((s) => s.id === activeModalSourceId) ||
              (!videoChannelSources.some((s) => s.id === activeModalSourceId) && isDramaChannel))
        );
        const modalSourceName =
          allStreamChannelSources.find((s) => s.id === activeModalSourceId)?.name ??
          resolvedActiveVideoSource?.name;
        const modalWatchRecord =
          selectedVideo && activeModalSourceId
            ? (videoWatchByCompositeKey.get(`${activeModalSourceId}::${selectedVideo.id}`) ?? null)
            : null;
        const handleCloseModal = () => {
          lastSyncedVideoProgressKeyRef.current = '';
          setVideoWatchHistory(loadVideoWatchHistory());
          setSelectedVideo(null);
          setSelectedVideoSourceIdModal(null);
        };
        if (isSelectedVideoDrama) {
          return (
            <ShortDramaPlayerSheet
              visible={selectedVideo !== null}
              video={selectedVideo}
              catalog={safeDiscoveryVideoItems}
              sourceName={modalSourceName}
              sourceId={activeModalSourceId ?? ''}
              // 短剧 / AI 漫剧 / 18+ 短剧普遍存在 480p / 1080×608 / 720×394 等非标竖屏码率，
              // 统一关闭 1280×720 强制拦截，避免精品 18+ / 豆资源 18+ / 黄果 / 量子等源误报不可播。
              enforceHd={false}
              watchRecord={modalWatchRecord}
              onSelectDrama={(nextDrama) =>
                openVideoDetail(nextDrama as MacCmsVideo, activeModalSourceId)
              }
              onClose={handleCloseModal}
              onSaveWatchProgress={handleSaveVideoWatchProgress}
              onUpdateSeriesPrefs={handleUpdateVideoSeriesPrefs}
            />
          );
        }
        return (
          <VideoDetailSheet
            visible={selectedVideo !== null}
            video={selectedVideo}
            suggestions={
              selectedVideo && !selectedVideo.isLive && selectedVideoSourceIdModal === activeVideoSourceId ? (
                <VideoSuggestions current={selectedVideo} catalog={safeDiscoveryVideoItems} onOpen={openVideoDetail} />
              ) : null
            }
            sourceName={modalSourceName}
            sourceId={activeModalSourceId ?? ''}
            // videoQuality 仅作为书城画质分层角标；实际影视/国漫/日漫/直播/18+ 片库普遍包含
            // 960×720（4:3 动漫）、1280×544（宽银幕裁边）、480p/540p 及未声明分辨率的 m3u8，
            // 统一关闭 1280×720 硬拦截，改由播放器在多码率流中自动优先选择最高清档位。
            enforceHd={false}
            watchRecord={modalWatchRecord}
            onClose={handleCloseModal}
            onSaveWatchProgress={handleSaveVideoWatchProgress}
            onUpdateSeriesPrefs={handleUpdateVideoSeriesPrefs}
          />
        );
      })()}

      <StoreHistorySheet
        visible={historySheetVisible}
        initialFilter={historySheetInitialFilter}
        items={unifiedHistoryItems}
        busyItemId={resumingHistoryItemId}
        onClose={() => setHistorySheetVisible(false)}
        onResumeItem={(item) => void handleResumeHistoryItem(item)}
        onChatBook={(item) => void handleChatHistoryBook(item)}
        onRemoveItem={handleRemoveHistoryItem}
        onClearFilter={handleClearHistoryFilter}
      />

      <SourceMarketSheet
        visible={sourceMarketMode !== null}
        mode={sourceMarketMode ?? 'discover'}
        initialFilter={sourceMarketVideoFilter}
        onClose={() => {
          setSourceMarketMode(null);
          setSourceMarketVideoFilter(undefined);
        }}
        onDiscover={() => setSourceMarketMode('discover')}
        channel={activeChannel}
        existingSources={bookSources}
        switchableSources={isStreamVideoChannel ? activeStreamChannelSources : activeChannelSources}
        videoCategories={switcherCategories}
        activeVideoCategoryId={videoCategoryId}
        activeSourceId={isStreamVideoChannel ? activeVideoSourceId : activeSourceId}
        onSelectSource={handleSelectChannelSource}
        onAddPreset={handleAddCuratedPreset}
        onAddPresets={handleBatchAddCuratedPresets}
        onOpenSourceManager={() =>
          router.push(
            (isDramaChannel
              ? '/settings?section=books&sourceTab=drama'
              : isVideoChannel
                ? '/settings?section=books&sourceTab=video'
                : isComicChannel
                  ? '/settings?section=books&sourceTab=comic'
                  : '/settings?section=books') as Href
          )
        }
        addingPresetId={addingPresetId}
      />
    </View>
  );
}

const SILK_GLASS_SHADOW_WEB: ViewStyle =
  Platform.OS === 'web'
    ? ({
        backdropFilter: 'blur(22px)',
        WebkitBackdropFilter: 'blur(22px)',
        boxShadow:
          '0 8px 26px rgba(24,36,30,0.045), 0 1px 2px rgba(24,36,30,0.02)',
      } as unknown as ViewStyle)
    : {
        shadowColor: '#18241E',
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 4 },
        elevation: 2,
      };

const SILK_PILL_SHADOW_WEB: ViewStyle =
  Platform.OS === 'web'
    ? ({
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
        boxShadow: '0 4px 12px rgba(24,36,30,0.038)',
      } as unknown as ViewStyle)
    : {
        shadowColor: '#18241E',
        shadowOpacity: 0.05,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 1,
      };

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: PAPER_CANVAS,
    position: 'relative',
    overflow: 'hidden',
  },
  surfaceDepthWrap: {
    flex: 1,
    minHeight: 0,
  },
  surfaceDepthWrapOpen: {
    borderRadius: 26,
    overflow: 'hidden',
  },
  shellBg: {
    backgroundColor: 'transparent',
  },
  shellContent: {
    paddingTop: 4,
    paddingBottom: 96,
  },
  tactilePressed: {
    opacity: 0.9,
    transform: [{ scale: 0.96 }],
  },

  // 2A1 3D 精装书封组件样式
  dawnBookOuter: {
    alignItems: 'center',
    flexShrink: 0,
  },
  dawnBookBody: {
    position: 'relative',
    borderTopLeftRadius: 3,
    borderBottomLeftRadius: 3,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
  },
  dawnBookNativeShadow: {
    shadowColor: '#121C18',
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: -2, height: 6 },
    elevation: 4,
  },
  dawnBookInnerClip: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderTopLeftRadius: 3,
    borderBottomLeftRadius: 3,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    overflow: 'hidden',
  },
  dawnBookPageEdge: {
    position: 'absolute',
    right: -3,
    top: 2.5,
    bottom: 2.5,
    width: 3,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: '#F3ECE0',
  },
  dawnBookSpineOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 6,
    flexDirection: 'row',
  },
  dawnBookSpineDark: {
    width: 3.5,
    height: '100%',
    backgroundColor: 'rgba(0,0,0,0.22)',
  },
  dawnBookSpineLight: {
    width: 1.5,
    height: '100%',
    backgroundColor: 'rgba(255,255,255,0.24)',
  },
  dawnBookRibbon: {
    position: 'absolute',
    bottom: -5,
    right: 7,
    width: 5,
    height: 10,
    backgroundColor: '#D6A254',
    zIndex: 2,
  },
  dawnShelvedCircleBadge: {
    position: 'absolute',
    top: -4,
    right: -5,
    width: 17,
    height: 17,
    borderRadius: 8.5,
    backgroundColor: INK_GREEN,
    borderWidth: 2,
    borderColor: PAPER_CANVAS,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 4,
  },
  dawnBookFloorShadow: {
    height: 5,
    marginTop: 5,
    borderRadius: 999,
    backgroundColor:
      Platform.OS === 'web' ? 'transparent' : 'rgba(24,36,30,0.08)',
  },

  // 顶部栏（2A1 朝霞画廊）
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 0,
    marginTop: 0,
    marginBottom: 12,
  },
  topBarWide: {
    marginTop: 4,
    marginBottom: 16,
  },
  topBarCompact: {
    gap: 6,
  },
  topBarTitleGroup: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  channelSegmentScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  channelSegmentScrollContent: {
    alignItems: 'center',
  },
  pageTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 22,
    fontWeight: '700',
    color: DAWN_INK,
    letterSpacing: -0.2,
  },
  pageTitleWide: {
    fontSize: 26,
  },
  bookCountPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT,
  },
  bookCountPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  topBarRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 8,
  },
  topBarRightActionsCompact: {
    gap: 5,
  },
  topBarRightActionsNarrow: {
    gap: 4,
  },
  topBackFeaturedBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.86)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    ...SILK_PILL_SHADOW_WEB,
  },
  topBackFeaturedBtnCompact: {
    minHeight: 36,
    paddingHorizontal: 9,
  },
  topBackFeaturedText: {
    fontSize: 13,
    fontWeight: '600',
    color: INK_GREEN,
  },
  topBackFeaturedTextCompact: {
    fontSize: 12,
  },
  sourceSwitchPillBtn: {
    maxWidth: 165,
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderWidth: 0.75,
    borderColor: 'rgba(25,94,71,0.18)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sourceSwitchPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  storeFooterActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  loadMoreInlineBtn: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderWidth: 0.75,
    borderColor: 'rgba(25,94,71,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreInlineText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: INK_GREEN,
  },
  loadMoreRemoteBtn: {
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderColor: 'rgba(25,94,71,0.2)',
  },
  loadMoreRemoteInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  loadMoreRemoteText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: INK_GREEN,
  },
  remoteSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 14,
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderWidth: 0.75,
    borderColor: 'rgba(25,94,71,0.18)',
  },
  remoteSearchBarText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: INK_GREEN,
    flexShrink: 1,
  },
  searchCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.86)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    ...SILK_PILL_SHADOW_WEB,
  },
  searchCircleBtnCompact: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  historyCircleBtn: {
    position: 'relative',
  },
  historyActiveDot: {
    position: 'absolute',
    top: 5,
    right: 5,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: WARM_ORANGE,
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  historyActiveDotCompact: {
    top: 4,
    right: 4,
  },

  // 1B. 「继续上次聊」轻薄丝绒带
  resumeStripCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: PAPER_SURFACE,
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    borderRadius: 18,
    paddingLeft: 10,
    paddingRight: 8,
    paddingVertical: 6,
    marginBottom: 9,
    ...SILK_GLASS_SHADOW_WEB,
  },
  resumeMainRow: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  resumeCopyCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  resumeKickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  resumeBreathDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: WARM_ORANGE,
    flexShrink: 0,
  },
  resumeKickerText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
    flexShrink: 1,
  },
  resumeBookTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 13,
    fontWeight: '700',
    color: DAWN_INK,
  },
  resumePrimaryBtn: {
    minHeight: 32,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 4px 10px rgba(25,94,71,0.20)' } as unknown as ViewStyle)
      : {}),
  },
  resumePrimaryBtnInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  resumePrimaryBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // 2. 分类胶囊条（单行横滑 + 全部展开网格）
  categorySectionWrap: {
    marginBottom: 10,
    gap: 8,
  },
  categorySectionWrapCompact: {
    marginBottom: 8,
    gap: 6,
  },
  categoryBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  categoryScroll: {
    flex: 1,
    minWidth: 0,
  },
  categoryScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    paddingRight: 8,
  },
  categoryPill: {
    paddingHorizontal: 13,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.84)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
  },
  categoryExpandBtn: {
    paddingHorizontal: 11,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    flexShrink: 0,
  },
  categoryExpandBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  categoryGridPanelScroll: {
    maxHeight: 236,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    ...SILK_GLASS_SHADOW_WEB,
  },
  categoryGridPanel: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    padding: 10,
  },
  categoryGridChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 11,
    backgroundColor: '#F4F1EA',
    borderWidth: 0.75,
    borderColor: 'rgba(25, 74, 59, 0.08)',
  },
  categoryGridChipMobile: {
    width: '48.5%',
  },
  categoryGridChipWide: {
    width: '32%',
  },
  categoryGridChipText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    fontWeight: '600',
    color: '#4A544F',
  },
  categoryGridChipCount: {
    fontSize: 12,
    fontWeight: '700',
    color: '#7A877F',
    flexShrink: 0,
    fontVariant: ['tabular-nums'],
  },
  categoryGridChipCountActive: {
    color: 'rgba(255,255,255,0.85)',
  },
  categoryContentBlock: {
    gap: 10,
  },
  categoryPillActive: {
    backgroundColor: INK_GREEN,
    borderColor: INK_GREEN,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 4px 12px rgba(25,94,71,0.22)' } as unknown as ViewStyle)
      : {}),
  },
  categoryPillText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#4A544F',
  },
  categoryPillTextActive: {
    color: '#FFFFFF',
    fontWeight: '600',
  },

  mainStack: {
    gap: 21,
    paddingBottom: 16,
  },
  mainStackCompact: {
    gap: 12,
    paddingBottom: 14,
  },

  // 状态卡（加载/无书源/错误）
  stateCard: {
    alignItems: 'center',
    paddingVertical: 30,
    paddingHorizontal: 18,
    gap: 10,
    borderRadius: 24,
    borderColor: CARD_BORDER,
    backgroundColor: PAPER_SURFACE,
    ...SILK_GLASS_SHADOW_WEB,
  },
  stateTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 16.5,
    fontWeight: '700',
    color: DAWN_INK,
    textAlign: 'center',
  },
  stateSub: {
    fontSize: 12.5,
    color: DAWN_MUTED,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 320,
  },

  // Recommendation grid
  sectionBlock: {
    gap: 15,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  sectionTitleCopy: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  sectionTitle: {
    fontSize: 19,
    fontWeight: '700',
    color: DAWN_INK,
  },
  sectionSub: {
    fontSize: 12.5,
    lineHeight: 19,
    color: DAWN_SUBTLE,
  },
  shuffleBtn: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.85)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    flexShrink: 0,
    ...SILK_PILL_SHADOW_WEB,
  },
  shuffleBtnText: {
    fontSize: 13,
    fontWeight: '500',
    color: INK_GREEN,
  },

  // 3 列精装书封网格
  coverGridStack: {
    gap: 17,
  },
  coverGridRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    ...(Platform.OS === 'web'
      ? ({
          contentVisibility: 'auto',
          containIntrinsicSize: '180px 250px',
        } as unknown as ViewStyle)
      : {}),
  },
  coverGridRowCompact: {
    gap: 8,
  },
  coverGridCell: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  coverTileFrame: {
    paddingTop: 4,
    alignItems: 'center',
  },
  coverTileMeta: {
    width: '100%',
    alignItems: 'center',
    marginTop: 11,
    gap: 3,
    paddingHorizontal: 2,
  },
  coverTileTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
    lineHeight: 20,
    textAlign: 'center',
  },
  coverTilePracticeCue: {
    fontSize: 12,
    fontWeight: '500',
    color: '#476B62',
    lineHeight: 18,
    textAlign: 'center',
  },

  // 展开全部 / 加载更多（丝绸胶囊）
  browseAllBar: {
    marginTop: 4,
    paddingVertical: 9,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.86)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    ...SILK_PILL_SHADOW_WEB,
  },
  browseAllBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  browseAllBarText: {
    fontSize: 12,
    fontWeight: '500',
    color: INK_GREEN,
  },
  loadMoreBtn: {
    marginTop: 2,
    paddingVertical: 9,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.86)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    ...SILK_PILL_SHADOW_WEB,
  },
  loadMoreText: {
    fontSize: 12,
    fontWeight: '500',
    color: INK_GREEN,
  },

  // 分类页「从一个场景开始」（2A1 丝绸轻卡）
  scenarioStack: {
    gap: 8,
  },
  scenarioCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: PAPER_SURFACE,
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    borderRadius: 16,
    paddingVertical: 10,
    paddingHorizontal: 12,
    ...SILK_GLASS_SHADOW_WEB,
  },
  scenarioCardBody: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  scenarioTagLine: {
    fontSize: 12.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  scenarioPrompt: {
    fontFamily: DAWN_SERIF,
    fontSize: 15,
    color: '#233B32',
    lineHeight: 22,
  },
  scenarioActionCol: {
    flexShrink: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  scenarioGoPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  scenarioGoText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },

  // 搜索 Sheet（2A1 胶囊输入框 + 热搜快选 + 关键词高亮）
  searchSheetBody: {
    gap: 12,
    paddingBottom: 12,
  },
  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    backgroundColor: PAPER_SURFACE_SOLID,
    borderWidth: 1,
    borderColor: 'rgba(25,74,59,0.12)',
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    color: DAWN_INK,
    padding: 0,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none' } as unknown as TextStyle)
      : {}),
  },
  searchClearBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  searchClearText: {
    fontSize: 12,
    color: '#7A837E',
    fontWeight: '600',
  },
  quickTagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  quickTagChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25,94,71,0.075)',
  },
  quickTagText: {
    fontSize: 12,
    color: INK_GREEN,
    fontWeight: '600',
  },
  searchCountHint: {
    fontSize: 12,
    color: DAWN_SUBTLE,
  },
  searchEmptyBox: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  searchEmptyText: {
    fontSize: 13,
    color: DAWN_SUBTLE,
    textAlign: 'center',
  },
  searchResultList: {
    gap: 8,
  },
  searchResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: PAPER_SURFACE_SOLID,
    borderWidth: 1,
    borderColor: 'rgba(25,40,34,0.07)',
  },
  searchResultCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  searchResultTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  searchResultTitle: {
    fontFamily: DAWN_SERIF,
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
  },
  searchHighlight: {
    backgroundColor: 'rgba(238,120,66,0.18)',
    color: '#A84312',
    borderRadius: 3,
  },
  searchResultMeta: {
    fontSize: 12,
    color: DAWN_MUTED,
  },

  // 选书详情 Sheet（2A1 朝霞画廊）
  detailBody: {
    gap: 12,
    paddingBottom: 12,
  },
  detailHeroCard: {
    borderRadius: 20,
    padding: 16,
    backgroundColor: 'rgba(255,255,255,0.78)',
    borderWidth: 1,
    borderColor: CARD_BORDER,
    position: 'relative',
    overflow: 'hidden',
  },
  detailHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  detailCoverCol: {
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  retryCoverBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderWidth: 1,
    borderColor: 'rgba(25,94,71,0.18)',
  },
  retryCoverBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  detailHeroInfo: {
    flex: 1,
    minWidth: 0,
    gap: 6,
  },
  detailBookTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 17,
    fontWeight: '700',
    color: DAWN_INK,
    lineHeight: 23,
  },
  detailBookAuthor: {
    fontSize: 12.5,
    color: DAWN_MUTED,
  },
  detailBadgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  detailMetaChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.048)',
  },
  detailMetaChipText: {
    fontSize: 12,
    color: '#4A544F',
    fontWeight: '500',
  },
  detailStatusChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  detailStatusChipShelved: {
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  detailStatusChipCloud: {
    backgroundColor: WARM_ORANGE_SOFT,
  },
  detailStatusChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  detailStatusChipTextShelved: {
    color: INK_GREEN,
  },
  detailStatusChipTextCloud: {
    color: '#B95419',
  },
  detailLimitedImportHint: {
    color: DAWN_MUTED,
    fontSize: 12,
    lineHeight: 18,
  },
  detailSourceChip: {
    maxWidth: 196,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25,94,71,0.075)',
  },
  detailSourceChipText: {
    fontSize: 12,
    fontWeight: '500',
    color: INK_GREEN,
  },
  detailDescBlock: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(25,40,34,0.07)',
    gap: 4,
  },
  detailDescHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  detailDescLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#6B7470',
  },
  detailDescToggle: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  detailDesc: {
    fontSize: 12.5,
    color: DAWN_MUTED,
    lineHeight: 19,
  },
  // 同名自建笔记与书城原书双入口提示卡
  personalConflictCard: {
    borderRadius: 16,
    backgroundColor: WARM_ORANGE_SOFT,
    borderWidth: 1,
    borderColor: 'rgba(238,120,66,0.28)',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 8,
  },
  personalConflictCopy: {
    gap: 4,
  },
  personalConflictTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#9C420E',
    lineHeight: 18,
  },
  personalConflictDesc: {
    fontSize: 12,
    color: '#7B4A27',
    lineHeight: 18,
  },
  personalConflictActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  personalConflictBtn: {
    paddingHorizontal: 12,
    minHeight: 36,
  },
  personalConflictLinkBtn: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  personalConflictLinkText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: WARM_ORANGE,
  },
  // 详情页推荐实战场景卡
  addToShelf: {
    minHeight: 36, alignSelf: 'flex-start', justifyContent:'center',
    backgroundColor:'#E3F1E9', borderRadius:18, paddingHorizontal:12, marginTop:4,
  },
  addLabel: { fontSize:13, fontWeight:'700', color:INK_GREEN },
  detailFirstPracticeCard: {
    borderRadius: 16,
    backgroundColor: 'rgba(25,94,71,0.055)',
    borderWidth: 1,
    borderColor: 'rgba(25,74,59,0.08)',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 6,
  },
  detailFirstPracticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  detailFirstPracticeEyebrow: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  detailFirstPracticeHeading: {
    fontFamily: DAWN_SERIF,
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
    lineHeight: 20,
  },
  detailFirstPracticeMethod: {
    fontSize: 12,
    color: DAWN_MUTED,
    lineHeight: 18,
  },
  // 详情双按钮（2A1 胶囊）
  detailActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detailPrimaryPillBtn: {
    flex: 1.16,
    minWidth: 0,
    minHeight: 48,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 6px 18px rgba(25,94,71,0.24)' } as unknown as ViewStyle)
      : {}),
  },
  detailPrimaryPillText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#FFFFFF',
    flexShrink: 1,
  },
  detailSecondaryPillBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.055)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
  },
  detailSecondaryPillBtnShelved: {
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  detailSecondaryPillText: {
    fontSize: 15,
    fontWeight: '600',
    color: DAWN_INK,
  },
  detailSecondaryPillTextShelved: {
    color: INK_GREEN,
  },

  // 旧版 v5.0 目录结构升级卡
  structureUpgradeCard: {
    borderRadius: 16,
    backgroundColor: '#F7F3EA',
    borderWidth: 0.75,
    borderColor: '#E3D8C5',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  structureUpgradeText: {
    fontSize: 12,
    color: DAWN_MUTED,
    lineHeight: 18,
  },
  structureUpgradeBtn: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 34,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderWidth: 1,
    borderColor: 'rgba(25,94,71,0.2)',
  },
  structureUpgradeBtnBusy: {
    opacity: 0.72,
  },
  structureUpgradeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
    flexShrink: 1,
  },
  upgradeFeedbackBox: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderWidth: 1,
  },
  upgradeFeedbackOk: {
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderColor: 'rgba(25,94,71,0.22)',
  },
  upgradeFeedbackError: {
    backgroundColor: colors.status.dangerSoft,
    borderColor: '#EBC2B7',
  },
  upgradeFeedbackText: {
    fontSize: 12,
    lineHeight: 18,
  },
  upgradeFeedbackTextOk: {
    color: INK_GREEN_DARK,
  },
  upgradeFeedbackTextError: {
    color: colors.status.danger,
  },
  detailErrorBox: {
    backgroundColor: colors.status.dangerSoft,
    borderWidth: 1,
    borderColor: '#EBC2B7',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  detailErrorText: {
    fontSize: 12.5,
    color: colors.status.danger,
    lineHeight: 18,
  },
  detailUnavailableComicAction: {
    opacity: 0.55,
  },
  detailPracticeBlock: {
    gap: 8,
  },
  detailSectionTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 14,
    fontWeight: '700',
    color: DAWN_INK,
  },
  detailScenarioList: {
    gap: 7,
  },
  detailScenarioCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 15,
    backgroundColor: PAPER_SURFACE_SOLID,
    borderWidth: 0.75,
    borderColor: 'rgba(25,40,34,0.07)',
  },
  detailScenarioCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2.5,
  },
  detailScenarioTag: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  detailScenarioPrompt: {
    fontFamily: DAWN_SERIF,
    fontSize: 12.5,
    color: '#3A433E',
    lineHeight: 18,
  },

  // 底部折叠技术信息
  techCollapseWrap: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(25,40,34,0.07)',
    paddingTop: 12,
    gap: 8,
  },
  techCollapseHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  techCollapseLabel: {
    fontSize: 12,
    color: '#7A837E',
    fontWeight: '600',
  },
  techCollapseToggle: {
    fontSize: 12,
    color: DAWN_MUTED,
  },
  techMetaGrid: {
    backgroundColor: 'rgba(25,40,34,0.03)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 4,
  },
  techMetaLine: {
    fontSize: 12,
    color: DAWN_MUTED,
    lineHeight: 18,
  },

  // 4 阶段下载校验条（2A1 精修胶囊进度卡）
  stageCard: {
    borderRadius: 16,
    backgroundColor: PAPER_SURFACE_SOLID,
    borderWidth: 1,
    borderColor: 'rgba(25,40,34,0.08)',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
  },
  stageCardError: {
    backgroundColor: colors.status.dangerSoft,
    borderColor: '#EBC2B7',
  },
  stageCardReady: {
    backgroundColor: 'rgba(232,244,239,0.72)',
    borderColor: 'rgba(25,94,71,0.2)',
  },
  stageHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  stageReadyBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: INK_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stageHeaderTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  stageHeaderTitleError: {
    color: colors.status.danger,
  },
  stageBytesText: {
    fontSize: 12,
    fontWeight: '600',
    color: INK_GREEN,
  },
  stageTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.06)',
    overflow: 'hidden',
  },
  stageFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: INK_GREEN,
  },
  stagePillsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  stageStepPill: {
    flex: 1,
    paddingVertical: 4,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageStepPillDone: {
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  stageStepPillCurrent: {
    backgroundColor: WARM_ORANGE_SOFT,
  },
  stageStepPillText: {
    fontSize: 12,
    color: '#8A928E',
    fontWeight: '500',
  },
  stageStepPillTextDone: {
    color: INK_GREEN,
    fontWeight: '600',
  },

  // ---- Store 2.0 双频道、源切换条、漫画引导、书架、列表视图、全源搜索与详情升级样式 ----
  shellNonScrollContent: {
    paddingTop: 4,
    paddingBottom: 0,
  },
  mainScrollFlex: {
    flex: 1,
  },
  channelSegmentTrack: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25, 40, 34, 0.065)',
    borderWidth: 1,
    borderColor: CARD_BORDER,
    gap: 2,
  },
  channelSegmentThumb: {
    position: 'absolute',
    left: 0,
    top: 3,
    bottom: 3,
    borderRadius: radius.pill,
    zIndex: 0,
  },
  channelSegmentBtn: {
    position: 'relative',
    zIndex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: radius.pill,
  },
  channelSegmentBtnBookActive: {
    backgroundColor: INK_GREEN,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 3px 10px rgba(25,94,71,0.22)' } as unknown as ViewStyle)
      : {}),
  },
  channelSegmentBtnComicActive: {
    backgroundColor: COMIC_SLATE,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 3px 10px rgba(18,28,32,0.26)' } as unknown as ViewStyle)
      : {}),
  },
  channelSegmentText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#46524C',
    ...(Platform.OS === 'web'
      ? ({ transition: 'color 220ms ease' } as unknown as TextStyle)
      : {}),
  },
  channelSegmentTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  channelSegmentTextActiveWeight: {
    fontWeight: '700',
  },
  channelCountBadge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(25, 40, 34, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    ...(Platform.OS === 'web'
      ? ({ transition: 'background-color 220ms ease' } as unknown as ViewStyle)
      : {}),
  },
  channelCountBadgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  channelCountBadgeText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: '#4B5751',
    fontVariant: ['tabular-nums'],
  },
  channelCountBadgeTextActive: {
    color: '#FFFFFF',
  },

  sourceControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  sourceControlsCompact: {
    marginBottom: 7,
  },
  videoToolsNarrow: { gap: 5 },
  videoSourceButton: { minHeight: 42, borderRadius: 12, gap: 5 },
  videoSourceButtonCompact: { flexGrow: 1, flexBasis: 0, paddingHorizontal: 8, gap: 4, justifyContent: 'center' },
  videoToolButton: { flexShrink: 0, minHeight: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  videoIconButton: { width: 42, paddingHorizontal: 0 },
  currentSourceButton: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    minWidth: 0,
    maxWidth: 440,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 5,
    gap: 8,
    borderRadius: 14,
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderWidth: 0.75,
    borderColor: 'rgba(25, 94, 71, 0.28)',
  },
  currentSourceButtonDark: {
    backgroundColor: COMIC_SLATE,
    borderColor: COMIC_SLATE,
  },
  currentSourceCopy: {
    flexShrink: 1,
    minWidth: 0,
    gap: 2,
  },
  currentSourceName: {
    fontSize: 13,
    color: INK_GREEN,
    fontWeight: '700',
  },
  currentSourceNameDark: {
    color: '#FFFFFF',
  },
  currentSourceMark: {
    flexShrink: 0,
    color: INK_GREEN,
    fontSize: 12,
    fontWeight: '700',
  },
  currentSourceMarkDark: {
    color: '#D8F2E6',
  },
  currentSourceChevron: {
    flexShrink: 0,
    transform: [{ rotate: '90deg' }],
  },
  discoverSourceControl: {
    flexShrink: 0,
    minHeight: 40,
  },
  discoverSourcePill: {
    minHeight: 32,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT,
    borderWidth: 0.75,
    borderStyle: 'dashed',
    borderColor: 'rgba(25, 94, 71, 0.32)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  discoverSourcePillComic: {
    backgroundColor: COMIC_SLATE_SOFT,
    borderColor: 'rgba(24, 35, 40, 0.28)',
  },
  discoverSourcePillText: {
    fontSize: 12,
    fontWeight: '700',
    color: INK_GREEN,
  },
  discoverSourcePillTextComic: {
    color: COMIC_SLATE,
  },
  categoryPillActiveComic: {
    backgroundColor: COMIC_SLATE,
    borderColor: COMIC_SLATE,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 4px 12px rgba(18,28,32,0.22)' } as unknown as ViewStyle)
      : {}),
  },

  // 漫画空源引导卡（深墨石青高对比视觉）
  comicOnboardCard: {
    borderRadius: 24,
    padding: 18,
    gap: 14,
    backgroundColor: '#141D21',
    borderWidth: 1,
    borderColor: 'rgba(140, 226, 192, 0.16)',
    ...(Platform.OS === 'web'
      ? ({
          backgroundImage:
            'linear-gradient(135deg, #131B1E 0%, #1B292E 60%, #172E28 100%)',
          boxShadow: '0 14px 32px rgba(13, 20, 22, 0.22)',
        } as unknown as ViewStyle)
      : {}),
  },
  comicOnboardHeader: {
    gap: 6,
  },
  comicOnboardEyebrowPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(140, 226, 192, 0.14)',
  },
  comicOnboardEyebrowText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#9BE7C9',
  },
  comicOnboardTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#F5FAF7',
    letterSpacing: -0.2,
  },
  comicOnboardSub: {
    fontSize: 13,
    lineHeight: 20,
    color: 'rgba(232, 244, 239, 0.80)',
  },
  comicOnboardPresetList: {
    gap: 8,
  },
  comicOnboardPresetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.065)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  comicOnboardPresetCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  comicOnboardPresetTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#F7FBF9',
  },
  comicOnboardPresetDesc: {
    fontSize: 12,
    lineHeight: 18,
    color: 'rgba(226, 239, 234, 0.78)',
  },
  comicOnboardPresetActionPill: {
    minWidth: 68,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
  },
  comicOnboardPresetActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  comicOnboardFooterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    paddingTop: 2,
  },
  comicOnboardMarketBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 14,
    minHeight: 40,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(140, 226, 192, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(140, 226, 192, 0.30)',
  },
  comicOnboardMarketBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D8F2E6',
  },
  comicOnboardGhostBtn: {
    paddingHorizontal: 14,
    minHeight: 40,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  comicOnboardGhostBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(235, 245, 240, 0.86)',
  },

  // 主题横向书架
  shelvesGroupStack: {
    gap: 20,
  },
  shelfBookCard: {
    alignItems: 'center',
    gap: 8,
  },
  shelfBookMeta: {
    width: '100%',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 2,
  },
  shelfBookTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: DAWN_INK,
    lineHeight: 18,
    textAlign: 'center',
  },
  shelfBookCue: {
    fontSize: 12,
    fontWeight: '500',
    color: '#4B6E64',
    textAlign: 'center',
  },

  // 筛选空态 & 列表视图
  filterEmptyCard: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
    gap: 12,
    borderRadius: 18,
    backgroundColor: PAPER_SURFACE,
    borderColor: CARD_BORDER,
  },
  filterEmptyTitle: {
    fontSize: 14,
    color: DAWN_MUTED,
    fontWeight: '500',
  },
  filterResetBtn: {
    paddingHorizontal: 16,
    minHeight: 36,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  filterResetBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: INK_GREEN,
  },
  libraryListStack: {
    gap: 10,
  },
  libraryListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 18,
    backgroundColor: PAPER_SURFACE,
    borderWidth: 1,
    borderColor: CARD_BORDER,
    ...SILK_GLASS_SHADOW_WEB,
    ...(Platform.OS === 'web'
      ? ({
          contentVisibility: 'auto',
          containIntrinsicSize: '100% 108px',
        } as unknown as ViewStyle)
      : {}),
  },
  libraryListCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  libraryListTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: DAWN_INK,
    lineHeight: 20,
  },
  libraryListAuthor: {
    fontSize: 12,
    color: DAWN_MUTED,
  },
  libraryListDesc: {
    fontSize: 12,
    color: DAWN_SUBTLE,
    lineHeight: 18,
  },
  libraryListChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  libraryListChipComic: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: COMIC_SLATE,
  },
  libraryListChipComicText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  libraryListChipMuted: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25, 40, 34, 0.055)',
  },
  libraryListChipMutedText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: '#4B5751',
  },
  libraryListChipShelved: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  libraryListChipShelvedText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: INK_GREEN,
  },

  // 搜索 Sheet：当前源 / 全源聚合分段条 & 来源分组头
  searchScopeTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: 'rgba(25, 40, 34, 0.06)',
    gap: 4,
  },
  searchScopeBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchScopeBtnActiveBook: {
    backgroundColor: INK_GREEN,
  },
  searchScopeBtnActiveComic: {
    backgroundColor: COMIC_SLATE,
  },
  searchScopeText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#4A5650',
  },
  searchScopeTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  crossSourceGroupList: {
    gap: 16,
  },
  crossSourceGroupBlock: {
    gap: 8,
  },
  crossSourceGroupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  crossSourceBadge: {
    maxWidth: '78%',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  crossSourceBadgeComic: {
    backgroundColor: COMIC_SLATE_SOFT,
  },
  crossSourceBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: INK_GREEN,
  },
  crossSourceBadgeTextComic: {
    color: COMIC_SLATE,
  },
  crossSourceGroupCount: {
    fontSize: 12,
    fontWeight: '600',
    color: DAWN_SUBTLE,
  },

  // 详情 Sheet 漫画专属徽章与按钮
  detailComicModeChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.pill,
    backgroundColor: COMIC_SLATE,
  },
  detailComicModeChipText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  detailPrimaryPillBtnComic: {
    backgroundColor: COMIC_SLATE,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 6px 18px rgba(18,28,32,0.28)' } as unknown as ViewStyle)
      : {}),
  },

  // 四频道窄屏分段紧凑间距 & 影视频道续播条 / 筛选条样式
  channelSegmentBtnCompact: {
    paddingHorizontal: 7,
    minHeight: 34,
    gap: 3,
  },
  channelSegmentTextCompact: {
    fontSize: 12.5,
  },
  videoResumeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#172125',
    borderWidth: 1,
    borderColor: 'rgba(140, 226, 192, 0.16)',
    borderRadius: 18,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 8,
    marginBottom: 10,
  },
  videoResumeDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E8A849',
    flexShrink: 0,
  },
  videoResumeKickerText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#9BE7C9',
    flexShrink: 1,
  },
  videoResumeTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#F5FAF7',
  },
  videoResumeBtn: {
    height: 29,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  videoResumeStrip: {
    marginBottom: 12,
  },
  videoDiscoveryStack: {
    gap: 16,
    paddingBottom: 20,
  },
  videoDiscoveryStackCompact: {
    gap: 11,
    paddingBottom: 16,
  },
  liveSectionsNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
    paddingStart: 12,
    paddingEnd: 7,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E6D8BE',
    backgroundColor: '#FAF6EB',
  },
  liveSectionsNoticeCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  liveSectionsNoticeTitle: {
    color: DAWN_INK,
    fontSize: 13,
    fontWeight: '700',
  },
  liveSectionsNoticeDetails: {
    color: DAWN_MUTED,
    fontSize: 12,
    lineHeight: 17,
  },
  liveSectionsRetry: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 9,
    gap: 5,
    minHeight: 36,
  },
  liveSectionsRetryText: {
    color: INK_GREEN,
    fontSize: 12,
    fontWeight: '700',
  },
});
