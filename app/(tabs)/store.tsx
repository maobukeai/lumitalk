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
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { getCuratedVideoQuality, getVideoSourceAccess, type VideoSourceProtocol } from '../../src/application/videoSourceAccess';
import {
  BOOK_COVER_PALETTE,
  BookIcon,
  CheckIcon,
  ChevronIcon,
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
  StoreHorizontalShelf,
  StoreQuickLinksBar,
  StoreRankingBoard,
  type ComicBadgeMetaLike,
  type ComicPreviewChapterItem,
  type StoreFilterBarState,
  type StoreHeroItem,
  type StoreQuickLinkItem,
  type StoreRankingEntry as StoreRankingCardEntry,
  type StoreViewMode,
} from '../../src/components/store';
import {
  VideoDetailSheet,
  VideoListRow,
  VideoPosterCard,
  VideoPosterCover,
  type VideoSeriesPrefsPatch,
  type VideoWatchProgressPayload,
} from '../../src/components/video';
import {
  OnlineComicReader,
  type OnlineComicProgressPayload,
} from '../../src/components/reader/OnlineComicReader';
import { resolveComicImageUrlForWeb } from '../../src/components/reader/comicManifest';
import {
  getCuratedPresetsByMediaKind,
  isAdultCuratedSource,
  isUnavailableCuratedSource,
  resolveSourceMediaKind,
  type CuratedSourcePreset,
} from '../../src/content/curatedBookSources';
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
  fetchComicChapterPreviewList,
  type ComicPreviewChapter,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import {
  getComicWatchRecord,
  loadComicWatchHistory,
  saveComicWatchRecord,
  toggleComicFollow,
  type ComicWatchRecord,
} from '../../src/infrastructure/bookSource/comicWatchHistory';
import type {
  MacCmsCategory,
  MacCmsVideo,
} from '../../src/infrastructure/video/macCmsClient';
import { fetchVideoSourceCatalog } from '../../src/infrastructure/video/m3uPlaylistClient';
import {
  loadVideoWatchHistory,
  saveVideoWatchRecord,
  updateVideoSeriesPrefs,
  type VideoWatchRecord,
} from '../../src/infrastructure/video/videoWatchHistory';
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
import { colors, radius, typography } from '../../src/theme/tokens';

// 2A1 朝霞画廊（Dawn Gallery Pro）局部视觉常量（不改动全局 src/theme/tokens.ts）
const PAPER_CANVAS = '#FAF8F4';
const PAPER_SURFACE = Platform.OS === 'android' ? '#FFFEFC' : 'rgba(255, 255, 255, 0.86)';
const PAPER_SURFACE_SOLID = '#FFFFFF';
const INK_GREEN = '#195E47';
const INK_GREEN_DARK = '#144B38';
const INK_GREEN_SOFT = 'rgba(25, 94, 71, 0.08)';
const INK_GREEN_SOFT_SOLID = '#E8F4EF';
const WARM_ORANGE = '#EE7842';
const WARM_ORANGE_SOFT = '#FFF2E6';
const CARD_BORDER = 'rgba(25, 74, 59, 0.085)';
const DAWN_INK = '#1B211E';
const DAWN_MUTED = '#5C6661';
const DAWN_SUBTLE = '#66706A';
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
  const [proxyFallback, setProxyFallback] = useState(false);
  useEffect(() => {
    setProxyFallback(false);
  }, [rawCoverUri]);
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
        setProxyFallback(true);
        return;
      }
    }
    onError();
  };
  const isGenericExternalCover = useMemo(() => {
    return /gutenberg\.org\/cache\/epub\/\d+\/pg\d+\.cover\./i.test(normalizedUri);
  }, [normalizedUri]);
  const cleanImprint = useMemo(() => {
    const trimmed = code?.trim() ?? '';
    if (!trimmed) return '晴语文库';
    if (/^opds-[a-z0-9]{6,}$/i.test(trimmed)) return '在线书库';
    return trimmed;
  }, [code]);
  const showRealImage =
    normalizedUri.length > 0 && !imageFailed && !isGenericExternalCover;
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

const COMIC_ONBOARDING_PRESET_IDS = [
  'mangadex-zh-ongoing',
  'mangadex-manhua-cn',
  'peppercarrot-open-comic',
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

type StoreTabChannel = 'book' | 'comic' | 'video';

interface VideoCatalogCacheEntry {
  items: MacCmsVideo[];
  categories: MacCmsCategory[];
  page: number;
  nextPage: number | null;
  loadedAt: number;
}

interface VideoFilterState {
  year: string;
  remarksMode: 'all' | 'hd' | 'updating';
  hasPosterOnly: boolean;
  sortBy: 'default' | 'year' | 'title';
}

const DEFAULT_VIDEO_FILTER_STATE: VideoFilterState = {
  year: 'all',
  remarksMode: 'all',
  hasPosterOnly: false,
  sortBy: 'default',
};

interface VideoSearchGroup {
  sourceId: string;
  sourceName: string;
  items: MacCmsVideo[];
}

function videoToRankingBookShim(video: MacCmsVideo): BookSourceBookItem {
  const yearNum = video.year && /^\d{4}$/.test(video.year.trim())
    ? Number.parseInt(video.year.trim(), 10)
    : null;
  return {
    id: video.id,
    code: video.id,
    title: video.title,
    author: video.director || video.actors || video.area || video.category || '',
    year: yearNum,
    categoryId: video.category || 'video',
    dimension: 'cognition',
    format: 'comic',
    path: video.id,
    sizeBytes: 0,
    description: video.description ?? undefined,
    coverUrl: video.posterUrl ?? undefined,
  };
}

function formatWatchSecShort(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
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
  preferredHex?: string | null
): string {
  const trimmed = preferredHex?.trim() ?? '';
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed;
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
}: {
  stage: BookSourceDownloadStage;
  ratio?: number | null;
  loadedBytes?: number;
  totalBytes?: number | null;
}): React.JSX.Element {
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

  return (
    <View
      style={[
        styles.stageCard,
        isError && styles.stageCardError,
        isReady && styles.stageCardReady,
      ]}
      accessibilityRole="progressbar"
    >
      <View style={styles.stageHeaderRow}>
        {isReady ? (
          <Animated.View
            style={[
              styles.stageReadyBadge,
              { transform: [{ scale: checkScale }] },
            ]}
          >
            <CheckIcon size={10} color="#FFFFFF" strokeWidth={2.8} />
          </Animated.View>
        ) : null}
        <Text
          style={[
            styles.stageHeaderTitle,
            isError && styles.stageHeaderTitleError,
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
                  ? '正在下载 EPUB 原书…'
                  : '正在拉取原书目录…'}
        </Text>
        <Text style={styles.stageBytesText}>
          {isError
            ? '重试'
            : totalBytes && stage === 'downloading'
              ? `${formatFileSize(loadedBytes ?? 0)} / ${formatFileSize(totalBytes)}`
              : `${percentValue}%`}
        </Text>
      </View>

      {!isError ? (
        <View style={styles.stageTrack}>
          <View style={[styles.stageFill, { width: `${percentValue}%` }]} />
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
                done && styles.stageStepPillDone,
                current && styles.stageStepPillCurrent,
              ]}
            >
              <Text
                style={[
                  styles.stageStepPillText,
                  done && styles.stageStepPillTextDone,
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
  const { isWide, isCompact, width } = useResponsiveLayout();
  const gridColumns =
    width >= 1240 ? 6 : width >= 1020 ? 5 : width >= 630 ? 4 : width < 349 ? 2 : 3;
  const coverWidth = Math.min(isWide ? 132 : 115, Math.max(74,
    Math.floor((width - (isWide ? 220 : 40)) / gridColumns * 0.79)));
  const comicGridWidth = Math.min(isWide ? 148 : 128, Math.max(84,
    Math.floor((width - (isWide ? 220 : 44)) / gridColumns * 0.88)));
  const mainScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const shelvesYRef = useRef<number>(0);
  const rankingsYRef = useRef<number>(0);
  const libraryYRef = useRef<number>(0);

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const datasetEpoch = useAppStore((s) => s.datasetEpoch);

  const bookSources = useAppStore((s) => s.bookSources);
  const activeBookSourceId = useAppStore((s) => s.activeBookSourceId);
  const bookSourceCatalogs = useAppStore((s) => s.bookSourceCatalogs);
  const bookSourceCoversBySourceId = useAppStore(
    (s) => s.bookSourceCoversBySourceId
  );
  const privateBookCoverDataUris = useAppStore(
    (s) => s.privateBookCoverDataUris
  );
  const bookSourceLoading = useAppStore((s) => s.bookSourceLoading);
  const bookSourceLoadingMore = useAppStore((s) => s.bookSourceLoadingMore);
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

  // Store 2.0 三频道（图书｜漫画｜影视）& 筛选 & 视图态
  const [activeChannel, setActiveChannel] = useState<StoreTabChannel>(() =>
    rawRouteChannel === 'comic' || rawRouteChannel === 'video'
      ? rawRouteChannel
      : 'book'
  );
  const manualChannelPickedRef = useRef<boolean>(
    rawRouteChannel === 'book' ||
      rawRouteChannel === 'comic' ||
      rawRouteChannel === 'video'
  );
  const lastSourceIdByChannelRef = useRef<Record<StoreTabChannel, string | null>>({
    book: null,
    comic: null,
    video: rawRouteChannel === 'video' && rawRouteSourceId ? rawRouteSourceId : null,
  });
  const [sourceMarketOpen, setSourceMarketOpen] = useState<boolean>(false);
  const [addingPresetId, setAddingPresetId] = useState<string | null>(null);
  const [filterState, setFilterState] = useState<StoreFilterBarState>(
    DEFAULT_STORE_FILTER_STATE
  );
  const [libraryViewMode, setLibraryViewMode] = useState<StoreViewMode>('grid');

  // 影视频道状态（支持 MacCMS 点播 & IPTV M3U 直播 + 观看历史 + 渐进无限分页）
  const [selectedVideoSourceId, setSelectedVideoSourceId] = useState<string | null>(
    rawRouteSourceId?.trim() || null
  );
  const [videoCategoryId, setVideoCategoryId] = useState<string | null>(null);
  const [videoCatalogCache, setVideoCatalogCache] = useState<
    Record<string, VideoCatalogCacheEntry>
  >({});
  const [videoLoading, setVideoLoading] = useState<boolean>(false);
  const [videoLoadingMore, setVideoLoadingMore] = useState<boolean>(false);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [videoRefreshSeq, setVideoRefreshSeq] = useState<number>(0);
  const [videoFilterState, setVideoFilterState] = useState<VideoFilterState>(
    DEFAULT_VIDEO_FILTER_STATE
  );
  const [videoWatchHistory, setVideoWatchHistory] = useState<VideoWatchRecord[]>(
    () => loadVideoWatchHistory()
  );
  const [comicWatchHistory, setComicWatchHistory] = useState<ComicWatchRecord[]>(
    () => loadComicWatchHistory()
  );
  const [onlineComicSession, setOnlineComicSession] = useState<{
    book: BookSourceBookItem;
    sourceId: string;
    initialChapterIndex: number;
    initialPageIndex: number;
  } | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<MacCmsVideo | null>(null);
  const [selectedVideoSourceIdModal, setSelectedVideoSourceIdModal] = useState<
    string | null
  >(null);
  const [resumingVideoWatch, setResumingVideoWatch] = useState<boolean>(false);
  const [videoRemoteSearchMap, setVideoRemoteSearchMap] = useState<
    Record<string, MacCmsVideo[]>
  >({});
  const [videoRemoteSearchTag, setVideoRemoteSearchTag] = useState<string>('');
  const lastHandledRouteParamKeyRef = useRef<string>('');

  useFocusEffect(
    useCallback(() => {
      setVideoWatchHistory(loadVideoWatchHistory());
      setComicWatchHistory(loadComicWatchHistory());
    }, [])
  );

  // 页面视图状态
  const [activeTabId, setActiveTabId] = useState<string>(FEATURED_TAB_ID);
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
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchScope, setSearchScope] = useState<'current' | 'all'>('current');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [remoteSearching, setRemoteSearching] = useState<boolean>(false);
  const [remoteSearchBooks, setRemoteSearchBooks] = useState<
    BookSourceBookItem[] | null
  >(null);
  const [remoteSearchQueryTag, setRemoteSearchQueryTag] = useState<string>('');
  const [crossSourceRemoteMap, setCrossSourceRemoteMap] = useState<
    Record<string, BookSourceBookItem[]>
  >({});
  const [crossSourceRemoteTag, setCrossSourceRemoteTag] = useState<string>('');

  // 选书/漫画详情 Sheet
  const [selectedBook, setSelectedBook] = useState<BookSourceBookItem | null>(
    null
  );
  const [selectedBookSourceId, setSelectedBookSourceId] = useState<
    string | null
  >(null);
  const [comicPreviewChapters, setComicPreviewChapters] = useState<
    ComicPreviewChapter[]
  >([]);
  const [comicPreviewTotalCount, setComicPreviewTotalCount] =
    useState<number>(0);
  const [comicPreviewLoading, setComicPreviewLoading] =
    useState<boolean>(false);
  const [comicPreviewError, setComicPreviewError] = useState<string | null>(
    null
  );
  const [comicPreviewNote, setComicPreviewNote] = useState<string | null>(null);
  const [comicPreviewRetryKey, setComicPreviewRetryKey] = useState<number>(0);
  const [openingChapterIndex, setOpeningChapterIndex] = useState<number | null>(
    null
  );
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

  const isAnySheetOpen =
    searchOpen ||
    selectedBook !== null ||
    selectedVideo !== null ||
    onlineComicSession !== null ||
    sourceMarketOpen;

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
        (src) => src.enabled && resolveSourceMediaKind(src) !== 'video' &&
          !isUnavailableCuratedSource({ ...src, mediaKind: 'comic' })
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
        if (!src.enabled) return [];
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

  // 响应 URL 参数 ?channel=book|comic|video & ?sourceId=...
  useEffect(() => {
    const ch = rawRouteChannel?.trim().toLowerCase() ?? '';
    const sid = rawRouteSourceId?.trim() ?? '';
    const paramKey = `${ch}::${sid}`;
    if (!ch && !sid) return;
    if (lastHandledRouteParamKeyRef.current === paramKey) return;
    lastHandledRouteParamKeyRef.current = paramKey;

    if (ch === 'book' || ch === 'comic' || ch === 'video') {
      manualChannelPickedRef.current = true;
      setActiveChannel(ch);
      if (sid) {
        lastSourceIdByChannelRef.current[ch] = sid;
        if (ch === 'video') {
          setSelectedVideoSourceId(sid);
        } else {
          selectBookSource(sid);
        }
      }
    } else if (sid) {
      const matchedVideo = videoChannelSources.find((v) => v.id === sid);
      if (matchedVideo) {
        manualChannelPickedRef.current = true;
        setActiveChannel('video');
        setSelectedVideoSourceId(sid);
        lastSourceIdByChannelRef.current.video = sid;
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
          selectBookSource(sid);
        }
      }
    }
  }, [
    rawRouteChannel,
    rawRouteSourceId,
    videoChannelSources,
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
  const activeChannelSources = isComicChannel
    ? comicChannelSources
    : bookChannelSources;

  const resolvedActiveVideoSource = useMemo(() => {
    if (selectedVideoSourceId) {
      const matched = videoChannelSources.find(
        (s) => s.id === selectedVideoSourceId
      );
      if (matched) return matched;
    }
    const remembered = lastSourceIdByChannelRef.current.video;
    if (remembered) {
      const matched = videoChannelSources.find((s) => s.id === remembered);
      if (matched) return matched;
    }
    return videoChannelSources[0] ?? null;
  }, [videoChannelSources, selectedVideoSourceId]);

  useEffect(() => {
    if (resolvedActiveVideoSource) {
      lastSourceIdByChannelRef.current.video = resolvedActiveVideoSource.id;
    }
  }, [resolvedActiveVideoSource]);

  const activeVideoSourceId = resolvedActiveVideoSource?.id ?? null;
  const activeVideoCacheKey = activeVideoSourceId
    ? `${activeVideoSourceId}::${videoCategoryId ?? ''}`
    : '';
  const activeVideoData = activeVideoCacheKey
    ? (videoCatalogCache[activeVideoCacheKey] ?? null)
    : null;

  // 切换影视源时重置分类与筛选
  useEffect(() => {
    setVideoCategoryId(null);
    setVideoFilterState(DEFAULT_VIDEO_FILTER_STATE);
    setVideoError(null);
  }, [activeVideoSourceId]);

  // 切换影视分类时重置本地筛选条件（确保父分类聚合返回的新片单不被旧年份/状态筛选误隐藏）
  useEffect(() => {
    setVideoFilterState(DEFAULT_VIDEO_FILTER_STATE);
  }, [videoCategoryId]);

  // 进入影视频道且当前源/分类尚无缓存时拉取第 1 页片单
  useEffect(() => {
    if (!isVideoChannel || !resolvedActiveVideoSource || !activeVideoCacheKey) {
      return;
    }
    if (videoCatalogCache[activeVideoCacheKey]) {
      setVideoError(null);
      return;
    }
    const controller = new AbortController();
    setVideoLoading(true);
    setVideoError(null);
    void fetchVideoSourceCatalog({
      catalogUrl: resolvedActiveVideoSource.catalogUrl,
      page: 1,
      categoryId: videoCategoryId ?? undefined,
      adultSource: resolvedActiveVideoSource.adult,
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        setVideoCatalogCache((prev) => ({
          ...prev,
          [activeVideoCacheKey]: {
            items: res.items,
            categories: res.categories ?? [],
            page: res.page,
            nextPage: res.nextPage,
            loadedAt: Date.now(),
          },
        }));
        setVideoLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setVideoError(
          err instanceof Error && err.message.trim()
            ? err.message
            : '暂时无法连接该影视源，请重试或切换其他片源。'
        );
        setVideoLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [
    isVideoChannel,
    resolvedActiveVideoSource,
    activeVideoCacheKey,
    videoCategoryId,
    videoCatalogCache,
    videoRefreshSeq,
  ]);

  const resolvedActiveSource = useMemo(() => {
    if (activeBookSourceId) {
      const matched = activeChannelSources.find(
        (src) => src.id === activeBookSourceId
      );
      if (matched) return matched;
    }
    const rememberedId = lastSourceIdByChannelRef.current[activeChannel];
    if (rememberedId) {
      const remembered = activeChannelSources.find(
        (src) => src.id === rememberedId
      );
      if (remembered) return remembered;
    }
    return activeChannelSources[0] ?? null;
  }, [activeChannelSources, activeBookSourceId, activeChannel]);

  useEffect(() => {
    if (resolvedActiveSource) {
      lastSourceIdByChannelRef.current[activeChannel] = resolvedActiveSource.id;
    }
  }, [resolvedActiveSource, activeChannel]);

  const activeSourceId = resolvedActiveSource?.id ?? null;
  const activeCatalogEntry = activeSourceId
    ? (bookSourceCatalogs[activeSourceId] ?? null)
    : null;
  const activeCatalog = activeCatalogEntry?.catalog ?? null;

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

  // 切换分类时重置场景轮换
  useEffect(() => {
    setScenarioBatchIndex(0);
  }, [activeTabId, activeSourceId]);

  const categories = useMemo<BookSourceCategory[]>(() => {
    return activeCatalog?.categories ?? [];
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

  // 安全获取目录书的真实封面 URI（支持跨源指定 sourceIdOverride）：
  // - 私有鉴权源：严禁直传需鉴权 HTTP 地址导致 401 裂图，仅返回 Store 鉴权缓存的 data:image/... URI；
  // - 公共书源：直接走轻量缩略图直连，保持秒开体验。
  const resolveCoverUri = useCallback(
    (
      book: BookSourceBookItem,
      sourceIdOverride?: string | null
    ): string | null => {
      const targetSid = sourceIdOverride ?? activeSourceId;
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
      return getCoverUriForCatalogBook(targetSid, book);
    },
    [
      activeSourceId,
      resolvedActiveSource,
      bookSources,
      privateBookCoverDataUris,
      getCoverUriForCatalogBook,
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

  // 漫画频道「上次追到」续看带
  const comicContinueReadingRecord = useMemo<{
    record: ComicWatchRecord;
    source: (typeof comicChannelSources)[number];
  } | null>(() => {
    if (!isComicChannel || comicWatchHistory.length === 0) return null;
    const sourceMap = new Map(comicChannelSources.map((s) => [s.id, s]));
    for (const rec of comicWatchHistory) {
      if (!rec.chapterId && rec.pageIndex === 0 && rec.totalPages === 0) {
        continue;
      }
      const src = sourceMap.get(rec.sourceId);
      if (src) return { record: rec, source: src };
    }
    return null;
  }, [isComicChannel, comicWatchHistory, comicChannelSources]);

  // 当前源已入架目录书 ID 集合（在线漫画同时合并 0ms 追漫状态，供筛选器与角标共用）
  const importedCatalogIdSet = useMemo<Set<string>>(() => {
    const set = new Set<string>();
    if (!activeCatalog || !activeSourceId) return set;
    for (const book of activeCatalog.books) {
      if (book.format === 'comic' && comicFollowedIdSet.has(book.id)) {
        set.add(book.id);
        continue;
      }
      const st = findBookImportStatusForCatalogBook(book, activeSourceId);
      if (st.importedBookId) {
        set.add(book.id);
      }
    }
    return set;
  }, [
    activeCatalog,
    activeSourceId,
    comicFollowedIdSet,
    knowledgeItems,
    bookShelf,
    findBookImportStatusForCatalogBook,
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
        coverColor: resolveDimensionCoverColor(book.dimension, book.coverColor),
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

  // 继续观看条：优先匹配当前启用非成人源（或当前正处于的成人源）
  const videoContinueWatchingRecord = useMemo<{
    record: VideoWatchRecord;
    source: (typeof videoChannelSources)[number];
  } | null>(() => {
    if (!isVideoChannel || videoWatchHistory.length === 0) return null;
    const sourceMap = new Map(videoChannelSources.map((s) => [s.id, s]));
    for (const rec of videoWatchHistory) {
      const src = sourceMap.get(rec.sourceId);
      if (!src) continue;
      if (
        (rec.rating === 'adult' || src.adult) &&
        src.id !== activeVideoSourceId
      ) {
        continue;
      }
      return { record: rec, source: src };
    }
    return null;
  }, [isVideoChannel, videoWatchHistory, videoChannelSources, activeVideoSourceId]);

  const rawVideoItems = useMemo<MacCmsVideo[]>(
    () => activeVideoData?.items ?? [],
    [activeVideoData]
  );

  // 非成人源的精选 Hero / 书架 / TOP 9 严格剔除 18+ 条目
  const safeDiscoveryVideoItems = useMemo<MacCmsVideo[]>(() => {
    if (!isVideoChannel) return [];
    if (resolvedActiveVideoSource?.adult) return rawVideoItems;
    return rawVideoItems.filter((v) => v.rating !== 'adult');
  }, [isVideoChannel, resolvedActiveVideoSource, rawVideoItems]);

  const videoByIdMap = useMemo(() => {
    const map = new Map<string, MacCmsVideo>();
    for (const v of rawVideoItems) {
      if (!map.has(v.id)) map.set(v.id, v);
    }
    return map;
  }, [rawVideoItems]);

  const visibleVideoCategories = useMemo<MacCmsCategory[]>(() => {
    if (!isVideoChannel || !activeVideoSourceId) return [];
    const baseKey = `${activeVideoSourceId}::`;
    const cats =
      videoCatalogCache[baseKey]?.categories ??
      activeVideoData?.categories ??
      [];
    if (resolvedActiveVideoSource?.adult) return cats;
    return cats.filter((cat) => !cat.adult);
  }, [
    isVideoChannel,
    activeVideoSourceId,
    videoCatalogCache,
    activeVideoData,
    resolvedActiveVideoSource,
  ]);

  const videoHeroItems = useMemo<StoreHeroItem[]>(() => {
    if (!isVideoChannel || videoCategoryId !== null) return [];
    const scored = [...safeDiscoveryVideoItems]
      .map((v, idx) => ({
        v,
        idx,
        score:
          (v.posterUrl ? 100 : 0) +
          (v.description && v.description.length > 20 ? 30 : 0) +
          (v.remarks ? 12 : 0) +
          (v.year ? 8 : 0) -
          idx * 0.2,
      }))
      .sort((a, b) => b.score - a.score || a.idx - b.idx);

    const picked: MacCmsVideo[] = [];
    const seenCat = new Set<string>();
    for (const entry of scored) {
      if (picked.length >= 5) break;
      const catKey = (entry.v.category ?? '').trim();
      if (catKey && seenCat.has(catKey) && scored.length > 10) continue;
      picked.push(entry.v);
      if (catKey) seenCat.add(catKey);
    }
    for (const entry of scored) {
      if (picked.length >= 5) break;
      if (!picked.some((p) => p.id === entry.v.id)) picked.push(entry.v);
    }

    return picked.map((v) => ({
      id: v.id,
      title: v.title,
      author: [v.year, v.area, v.director || v.actors]
        .filter(Boolean)
        .join(' · ') || undefined,
      description:
        v.description?.trim() ||
        [v.category, v.remarks, v.lines.length > 1 ? `${v.lines.length} 条播放线路` : null]
          .filter(Boolean)
          .join(' · ') ||
        undefined,
      eyebrow: [
        v.isLive ? '在线直播' : v.category || '影视精选',
        v.remarks,
        v.year,
      ]
        .filter(Boolean)
        .join(' · '),
      badge: v.remarks ?? v.year ?? undefined,
      coverUri: v.posterUrl,
      comicMeta: {
        modeLabel: v.isLive ? '直播' : v.category || '点播',
        statusLabel: v.remarks ?? v.year ?? null,
      },
    }));
  }, [isVideoChannel, videoCategoryId, safeDiscoveryVideoItems]);

  const videoHeroIdSet = useMemo(
    () => new Set(videoHeroItems.map((h) => h.id)),
    [videoHeroItems]
  );

  // 自动按热门分类分组出 2–4 个横向影视片单
  const videoShelves = useMemo<
    Array<{ id: string; title: string; subtitle: string; badge?: string; items: MacCmsVideo[] }>
  >(() => {
    if (!isVideoChannel || videoCategoryId !== null || safeDiscoveryVideoItems.length === 0) {
      return [];
    }
    const pool = safeDiscoveryVideoItems.filter((v) => !videoHeroIdSet.has(v.id));
    const effectivePool = pool.length >= 4 ? pool : safeDiscoveryVideoItems;

    const groups = new Map<string, MacCmsVideo[]>();
    for (const item of effectivePool) {
      const cat = item.category?.trim() || (item.isLive ? '直播频道' : '精选片单');
      const list = groups.get(cat);
      if (list) list.push(item);
      else groups.set(cat, [item]);
    }

    const sortedGroups = Array.from(groups.entries())
      .filter(([, list]) => list.length >= 2)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 4);

    if (sortedGroups.length > 0) {
      return sortedGroups.map(([catLabel, list], idx) => ({
        id: `vshelf-${idx}-${catLabel}`,
        title: catLabel,
        subtitle: list[0]?.isLive ? '实时直播源，即点即看' : `近期热播 ${catLabel} 精选`,
        badge: `${list.length} 部`,
        items: list.slice(0, 12),
      }));
    }

    return [
      {
        id: 'vshelf-latest',
        title: resolvedActiveVideoSource?.videoProtocol === 'm3u_iptv' ? '热门频道' : '最新上线',
        subtitle: '点击海报即可在线播放与选集',
        badge: `${effectivePool.length} 部`,
        items: effectivePool.slice(0, 12),
      },
    ];
  }, [
    isVideoChannel,
    videoCategoryId,
    safeDiscoveryVideoItems,
    videoHeroIdSet,
    resolvedActiveVideoSource,
  ]);

  const videoRankingEntries = useMemo<StoreRankingCardEntry[]>(() => {
    if (!isVideoChannel || videoCategoryId !== null || safeDiscoveryVideoItems.length === 0) {
      return [];
    }
    return [...safeDiscoveryVideoItems]
      .map((v, idx) => ({
        v,
        idx,
        score:
          (v.posterUrl ? 50 : 0) +
          (v.remarks ? 15 : 0) +
          (v.lines.length > 1 ? 10 : 0) +
          (v.year && Number(v.year) >= 2024 ? 12 : 0) -
          idx * 0.6,
      }))
      .sort((a, b) => b.score - a.score || a.idx - b.idx)
      .slice(0, 9)
      .map(({ v }, rankIdx) => ({
        rank: rankIdx + 1,
        book: videoToRankingBookShim(v),
        badgeText: v.remarks || (v.isLive ? '直播' : v.year || '在线'),
        subtitle:
          [v.category, v.year, v.area].filter(Boolean).join(' · ') ||
          (v.isLive ? '公开直播流' : '影视点播'),
        coverUri: v.posterUrl,
      }));
  }, [isVideoChannel, videoCategoryId, safeDiscoveryVideoItems]);

  const availableVideoYears = useMemo<string[]>(() => {
    if (!isVideoChannel) return [];
    const counts = new Map<string, number>();
    for (const v of rawVideoItems) {
      const y = v.year?.trim();
      if (y && /^\d{4}$/.test(y)) {
        counts.set(y, (counts.get(y) ?? 0) + 1);
      }
    }
    return Array.from(counts.keys())
      .sort((a, b) => Number(b) - Number(a))
      .slice(0, 6);
  }, [isVideoChannel, rawVideoItems]);

  const filteredVideoItems = useMemo<MacCmsVideo[]>(() => {
    if (!isVideoChannel) return [];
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
        if (!/(?:hd|1080|4k|高清|蓝光|超清|tc|中字)/i.test(rem)) return false;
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
  }, [isVideoChannel, rawVideoItems, videoFilterState]);

  const visibleVideoItems = useMemo<MacCmsVideo[]>(
    () => filteredVideoItems.slice(0, renderedLibraryCount),
    [filteredVideoItems, renderedLibraryCount]
  );
  const visibleVideoRows = useMemo(
    () => chunkIntoRows(visibleVideoItems, gridColumns),
    [visibleVideoItems, gridColumns]
  );

  // 影视频道搜索结果（仅搜索抽屉打开且在影视频道时计算，零空转开销）
  const videoCurrentSearchResults = useMemo<MacCmsVideo[]>(() => {
    if (!searchOpen || !isVideoChannel || !activeVideoSourceId) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return safeDiscoveryVideoItems.slice(0, 12);
    }
    const localHits = rawVideoItems.filter((v) => {
      const hay = `${v.title} ${v.category ?? ''} ${v.actors ?? ''} ${v.director ?? ''} ${v.area ?? ''} ${v.year ?? ''}`.toLowerCase();
      return hay.includes(q);
    });
    const remoteHits =
      videoRemoteSearchTag.trim().toLowerCase() === q
        ? (videoRemoteSearchMap[activeVideoSourceId] ?? [])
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
    isVideoChannel,
    activeVideoSourceId,
    searchQuery,
    safeDiscoveryVideoItems,
    rawVideoItems,
    videoRemoteSearchTag,
    videoRemoteSearchMap,
  ]);

  const videoCrossSourceSearchGroups = useMemo<VideoSearchGroup[]>(() => {
    if (!searchOpen || !isVideoChannel) return [];
    const q = searchQuery.trim().toLowerCase();
    const hasRemote = q.length > 0 && videoRemoteSearchTag.trim().toLowerCase() === q;
    const groups: VideoSearchGroup[] = [];
    for (const src of videoChannelSources) {
      if (src.adult && src.id !== activeVideoSourceId) continue;
      const baseEntry = videoCatalogCache[`${src.id}::`];
      const cachedItems = baseEntry?.items ?? [];
      const localHits = q
        ? cachedItems.filter((v) => {
            const hay = `${v.title} ${v.category ?? ''} ${v.actors ?? ''} ${v.director ?? ''}`.toLowerCase();
            return hay.includes(q);
          })
        : cachedItems.filter((v) => src.adult || v.rating !== 'adult').slice(0, 4);
      const remoteHits = hasRemote ? (videoRemoteSearchMap[src.id] ?? []) : [];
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
    isVideoChannel,
    searchQuery,
    videoRemoteSearchTag,
    videoRemoteSearchMap,
    videoChannelSources,
    activeVideoSourceId,
    videoCatalogCache,
  ]);

  const videoCrossSourceTotalHits = useMemo(
    () => videoCrossSourceSearchGroups.reduce((sum, g) => sum + g.items.length, 0),
    [videoCrossSourceSearchGroups]
  );

  const activeVisibleTotalCount = isVideoChannel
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

  // 搜索 Sheet 当前源过滤结果（仅搜索抽屉打开时计算，避免切换源/筛选时全量扫描）
  const searchResults = useMemo<BookSourceBookItem[]>(() => {
    if (!searchOpen || !activeCatalog) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return rankedFeaturedPool.slice(0, 12);
    }
    const localMatches = activeCatalog.books.filter((book) => {
      const catLabel =
        categoryLabelMap.get(book.categoryId)?.toLowerCase() ?? '';
      return (
        book.title.toLowerCase().includes(q) ||
        book.author.toLowerCase().includes(q) ||
        book.code.toLowerCase().includes(q) ||
        book.id.toLowerCase().includes(q) ||
        catLabel.includes(q)
      );
    });
    if (
      remoteSearchBooks &&
      remoteSearchQueryTag.trim().toLowerCase() === q
    ) {
      const seen = new Set(localMatches.map((b) => b.id));
      const merged = [...localMatches];
      for (const b of remoteSearchBooks) {
        if (!seen.has(b.id)) {
          seen.add(b.id);
          merged.push(b);
        }
      }
      return merged;
    }
    return localMatches;
  }, [
    searchOpen,
    activeCatalog,
    searchQuery,
    rankedFeaturedPool,
    categoryLabelMap,
    remoteSearchBooks,
    remoteSearchQueryTag,
  ]);

  // 搜索 Sheet 全源聚合结果（仅搜索抽屉打开时计算；跨当前频道所有已启用源）
  const crossSourceSearchGroups = useMemo<MergedCrossSourceGroup[]>(() => {
    if (!searchOpen) return [];
    const q = searchQuery.trim().toLowerCase();
    const rawGroups: CrossSourceSearchGroup[] = [];
    const hasMatchingRemote =
      q.length > 0 && crossSourceRemoteTag.trim().toLowerCase() === q;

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
    activeChannelSources,
    bookSourceCatalogs,
    searchQuery,
    crossSourceRemoteMap,
    crossSourceRemoteTag,
  ]);

  const crossSourceTotalHits = useMemo(
    () => crossSourceSearchGroups.reduce((sum, g) => sum + g.items.length, 0),
    [crossSourceSearchGroups]
  );

  const crossSourceRemoteCapableCount = useMemo(
    () =>
      activeChannelSources.filter((src) =>
        Boolean(bookSourceCatalogs[src.id]?.catalog?.searchUrlTemplate)
      ).length,
    [activeChannelSources, bookSourceCatalogs]
  );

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
    searchResults,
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

  // 在线流式漫画判定（format === 'comic' 直接流式阅读，绝不触发整本下载入库）
  const isSelectedOnlineComic = Boolean(
    selectedBook && selectedBook.format === 'comic'
  );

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

  // 漫画详情在线章节预览按需加载（带 AbortController 与 30 条 LRU 缓存）
  useEffect(() => {
    if (!selectedBook || !isSelectedComic || !selectedBookSource) {
      setComicPreviewChapters([]);
      setComicPreviewTotalCount(0);
      setComicPreviewLoading(false);
      setComicPreviewError(null);
      setComicPreviewNote(null);
      return;
    }

    const controller = new AbortController();
    setComicPreviewLoading(true);
    setComicPreviewError(null);
    setComicPreviewNote(null);

    fetchComicChapterPreviewList({
      book: selectedBook,
      source: selectedBookSource,
      catalog: selectedBookCatalog,
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        setComicPreviewChapters(res.chapters);
        setComicPreviewTotalCount(res.totalCount);
        setComicPreviewNote(res.note ?? null);
        setComicPreviewLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setComicPreviewChapters([]);
        setComicPreviewTotalCount(0);
        setComicPreviewError(
          err instanceof Error && err.message.trim()
            ? err.message
            : '暂时无法拉取在线章节目录，可直接点击「开始阅读」加载。'
        );
        setComicPreviewLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    selectedBook,
    isSelectedComic,
    selectedBookSource,
    selectedBookCatalog,
    comicPreviewRetryKey,
  ]);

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

  // 切换书源时重置搜索、筛选与展开状态
  useEffect(() => {
    setRemoteSearchBooks(null);
    setRemoteSearchQueryTag('');
    setActiveTabId(FEATURED_TAB_ID);
    setFilterState(DEFAULT_STORE_FILTER_STATE);
  }, [activeSourceId]);

  const handleSwitchChannel = (nextChannel: StoreTabChannel) => {
    if (nextChannel === activeChannel) return;
    manualChannelPickedRef.current = true;
    setActiveChannel(nextChannel);
    setActiveTabId(FEATURED_TAB_ID);
    setFilterState(DEFAULT_STORE_FILTER_STATE);
    setVideoFilterState(DEFAULT_VIDEO_FILTER_STATE);
    setRemoteSearchBooks(null);
    setRemoteSearchQueryTag('');
    setCrossSourceRemoteMap({});
    setCrossSourceRemoteTag('');
    setVideoRemoteSearchMap({});
    setVideoRemoteSearchTag('');
    if (nextChannel === 'video') {
      const rememberedId = lastSourceIdByChannelRef.current.video;
      const target =
        (rememberedId
          ? videoChannelSources.find((s) => s.id === rememberedId)
          : null) ??
        videoChannelSources[0] ??
        null;
      if (target) {
        setSelectedVideoSourceId(target.id);
      }
      mainScrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }
    const candidates =
      nextChannel === 'comic' ? comicChannelSources : bookChannelSources;
    const rememberedId = lastSourceIdByChannelRef.current[nextChannel];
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

  const handleSelectChannelSource = (sourceId: string) => {
    const matchedVideo = videoChannelSources.find((s) => s.id === sourceId);
    if (matchedVideo) {
      manualChannelPickedRef.current = true;
      lastSourceIdByChannelRef.current.video = matchedVideo.id;
      setActiveChannel('video');
      setSelectedVideoSourceId(matchedVideo.id);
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
    setActiveChannel(targetChannel);
    selectBookSource(target.id);
    if (!bookSourceCatalogs[target.id]) {
      void loadBookSourceCatalog(target.id);
    }
    showToast(`已切换：${target.name}`, 'info');
  };

  const handleAddCuratedPreset = async (preset: CuratedSourcePreset) => {
    if (addingPresetId || preset.adapterStatus !== 'ready') return;
    setAddingPresetId(preset.id);
    try {
      const targetChannel = preset.mediaKind;
      const normUrl = preset.catalogUrl.trim().replace(/\/+$/, '').toLowerCase();
      const existing = bookSources.find(
        (s) => resolveSourceMediaKind(s) === targetChannel &&
          s.catalogUrl.trim().replace(/\/+$/, '').toLowerCase() === normUrl
      );
      if (targetChannel === 'video' && existing && !getVideoSourceAccess(existing).canBrowse) {
        throw new Error('已有同地址的片源配置，请在来源管理中检查认证方式。');
      }
      const page = targetChannel === 'video'
        ? await fetchVideoSourceCatalog({
          catalogUrl: preset.catalogUrl,
          page: 1,
          adultSource: preset.adult,
        })
        : null;
      if (page && page.items.length === 0) {
        throw new Error('该片源暂时没有返回片单，可以稍后重试或换源。');
      }
      const target = existing ?? await saveBookSource({
        name: preset.name,
        catalogUrl: preset.catalogUrl,
        authType: preset.authType,
        enabled: targetChannel === 'video',
        mediaKind: targetChannel,
      });
      if (!target) {
        throw new Error(useAppStore.getState().bookSourceError || '添加源失败，请稍后重试。');
      }
      if (!page) {
        const catalog = await loadBookSourceCatalog(target.id, { forceRefresh: !target.enabled });
        if (!catalog?.books.length) {
          throw new Error(useAppStore.getState().bookSourceError || '该来源暂时没有返回目录，可以稍后重试或换源。');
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
          [`${targetSourceId}::`]: {
            items: page.items,
            categories: page.categories ?? [],
            page: page.page,
            nextPage: page.nextPage,
            loadedAt: Date.now(),
          },
        }));
      }
      manualChannelPickedRef.current = true;
      lastSourceIdByChannelRef.current[targetChannel] = targetSourceId;
      setActiveChannel(targetChannel);
      setSourceMarketOpen(false);
      if (targetChannel === 'video') {
        setSelectedVideoSourceId(targetSourceId);
      } else {
        selectBookSource(targetSourceId);
      }
    } finally {
      setAddingPresetId(null);
    }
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

  const handleSaveVideoWatchProgress = useCallback(
    (payload: VideoWatchProgressPayload) => {
      saveVideoWatchRecord(payload);
      setVideoWatchHistory(loadVideoWatchHistory());
    },
    []
  );

  const handleUpdateVideoSeriesPrefs = useCallback(
    (prefs: VideoSeriesPrefsPatch) => {
      const sid = selectedVideoSourceIdModal ?? activeVideoSourceId;
      if (!sid || !selectedVideo) return;
      updateVideoSeriesPrefs(sid, selectedVideo.id, prefs);
      setVideoWatchHistory(loadVideoWatchHistory());
    },
    [selectedVideoSourceIdModal, activeVideoSourceId, selectedVideo]
  );

  // 零下载秒开在线流式漫画阅读器（不调用 importBookFromBookSource）
  const openOnlineComicReader = useCallback(
    (
      book: BookSourceBookItem,
      sourceIdOverride?: string | null,
      options?: { chapterIndex?: number; pageIndex?: number }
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

  const handleContinueOnlineComic = useCallback(() => {
    if (!comicContinueReadingRecord) return;
    const { record, source } = comicContinueReadingRecord;
    const catalog = bookSourceCatalogs[source.id]?.catalog ?? null;
    const matchedBook =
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
    openOnlineComicReader(matchedBook, source.id, {
      chapterIndex: record.chapterIndex,
      pageIndex: record.pageIndex,
    });
  }, [comicContinueReadingRecord, bookSourceCatalogs, openOnlineComicReader]);

  const openVideoDetail = useCallback(
    (video: MacCmsVideo, sourceIdOverride?: string | null) => {
      setSelectedVideo(video);
      setSelectedVideoSourceIdModal(sourceIdOverride ?? activeVideoSourceId);
    },
    [activeVideoSourceId]
  );

  const handleContinueVideoWatch = async () => {
    if (!videoContinueWatchingRecord || resumingVideoWatch) return;
    const { record, source } = videoContinueWatchingRecord;
    // 先查本地所有已加载片单缓存
    for (const [cacheKey, entry] of Object.entries(videoCatalogCache)) {
      if (cacheKey.startsWith(`${source.id}::`)) {
        const hit = entry.items.find((v) => v.id === record.videoId);
        if (hit) {
          openVideoDetail(hit, source.id);
          return;
        }
      }
    }
    setResumingVideoWatch(true);
    try {
      const res = await fetchVideoSourceCatalog({
        catalogUrl: source.catalogUrl,
        page: 1,
        query: record.title,
        adultSource: source.adult,
      });
      const hit =
        res.items.find((v) => v.id === record.videoId) ??
        res.items.find((v) => v.title === record.title) ??
        res.items[0] ??
        null;
      if (hit) {
        openVideoDetail(hit, source.id);
      } else {
        showToast('未能从片源重新定位该影片，请在片单中重新选择。', 'warning');
      }
    } catch {
      showToast('片源连接失败，请稍后重试。', 'error');
    } finally {
      setResumingVideoWatch(false);
    }
  };

  const handleLoadMoreVideoPage = async () => {
    if (
      !resolvedActiveVideoSource ||
      !activeVideoCacheKey ||
      !activeVideoData ||
      activeVideoData.nextPage === null ||
      videoLoadingMore
    ) {
      return;
    }
    setVideoLoadingMore(true);
    try {
      const nextPageNum = activeVideoData.nextPage;
      const res = await fetchVideoSourceCatalog({
        catalogUrl: resolvedActiveVideoSource.catalogUrl,
        page: nextPageNum,
        categoryId: videoCategoryId ?? undefined,
        adultSource: resolvedActiveVideoSource.adult,
      });
      setVideoCatalogCache((prev) => {
        const existing = prev[activeVideoCacheKey];
        if (!existing) return prev;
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
      setRenderedLibraryCount((prev) => prev + STORE_RENDER_BATCH_SIZE);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '加载下一页片单失败',
        'error'
      );
    } finally {
      setVideoLoadingMore(false);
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

  const comicOnboardingPresets = useMemo<CuratedSourcePreset[]>(() => {
    const available = getCuratedPresetsByMediaKind('comic');
    const result: CuratedSourcePreset[] = [];
    for (const presetId of COMIC_ONBOARDING_PRESET_IDS) {
      const found = available.find((p) => p.id === presetId && p.adapterStatus === 'ready');
      if (found) result.push(found);
    }
    return result;
  }, []);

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

  const quickLinkItems = useMemo<StoreQuickLinkItem[]>(() => {
    if (isVideoChannel) {
      return [
        {
          id: 'video-ranking',
          label: '热播榜单',
          sublabel: 'TOP 9',
          icon: 'ranking',
          onPress: () => scrollToSection('rankings'),
        },
        {
          id: 'video-shelves',
          label: '精选片单',
          sublabel: videoShelves.length > 0 ? `${videoShelves.length} 组` : '热门',
          icon: 'shelves',
          onPress: () => scrollToSection('shelves'),
        },
        {
          id: 'video-all',
          label: '全部片库',
          sublabel: activeVideoData ? `${activeVideoData.items.length} 部` : '筛选',
          icon: 'library',
          onPress: () => scrollToSection('library'),
        },
        {
          id: 'video-market',
          label: '发现片源',
          sublabel: '点播/直播',
          icon: 'source',
          onPress: () => setSourceMarketOpen(true),
        },
      ];
    }
    if (isComicChannel) {
      return [
        {
          id: 'comic-ranking',
          label: '追漫热榜',
          sublabel: 'TOP 9',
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
          sublabel: activeCatalog ? `${activeCatalog.books.length} 部` : '筛选',
          icon: 'library',
          onPress: () => scrollToSection('library'),
        },
        {
          id: 'comic-market',
          label: '发现漫源',
          sublabel: '一键订阅',
          icon: 'source',
          onPress: () => setSourceMarketOpen(true),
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
        sublabel: activeCatalog ? `${activeCatalog.books.length} 本` : '筛选',
        icon: 'library',
        onPress: () => scrollToSection('library'),
      },
      {
        id: 'book-market',
        label: '发现书源',
        sublabel: 'OPDS 精选',
        icon: 'source',
        onPress: () => setSourceMarketOpen(true),
      },
    ];
  }, [
    isVideoChannel,
    isComicChannel,
    activeCatalog,
    activeVideoData,
    curatedShelves.length,
    videoShelves.length,
    scrollToSection,
  ]);

  const handleLoadMoreRemoteBooks = async () => {
    if (!activeSourceId || bookSourceLoadingMore || !activeCatalog?.nextPageUrl) {
      return;
    }
    await loadMoreBookSourceCatalog(activeSourceId);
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

    if (isVideoChannel) {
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
      !activeCatalog?.nextPageUrl ||
      bookSourceLoadingMore ||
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

  const handleRemoteSearchSubmit = async () => {
    const cleanQuery = searchQuery.trim();
    if (!cleanQuery || remoteSearching) {
      return;
    }
    if (isVideoChannel) {
      const targetSources =
        searchScope === 'all'
          ? videoChannelSources
              .filter((s) => !s.adult || s.id === activeVideoSourceId)
              .slice(0, 5)
          : resolvedActiveVideoSource
            ? [resolvedActiveVideoSource]
            : [];
      if (targetSources.length === 0) return;
      setRemoteSearching(true);
      try {
        const settled = await Promise.allSettled(
          targetSources.map(async (src) => {
            const res = await fetchVideoSourceCatalog({
              catalogUrl: src.catalogUrl,
              page: 1,
              query: cleanQuery,
              adultSource: src.adult,
            });
            return { sourceId: src.id, items: res.items };
          })
        );
        const nextMap: Record<string, MacCmsVideo[]> = {};
        for (const item of settled) {
          if (item.status === 'fulfilled' && item.value.items.length > 0) {
            nextMap[item.value.sourceId] = item.value.items;
          }
        }
        setVideoRemoteSearchMap(nextMap);
        setVideoRemoteSearchTag(cleanQuery);
      } finally {
        setRemoteSearching(false);
      }
      return;
    }

    if (searchScope === 'all') {
      const searchableSources = activeChannelSources
        .filter((src) =>
          Boolean(bookSourceCatalogs[src.id]?.catalog?.searchUrlTemplate)
        )
        .slice(0, 6);
      if (searchableSources.length === 0) {
        return;
      }
      setRemoteSearching(true);
      try {
        const settled = await Promise.allSettled(
          searchableSources.map(async (src) => {
            const res = await searchBookSourceRemote(src.id, cleanQuery);
            return { sourceId: src.id, books: res?.books ?? [] };
          })
        );
        const nextMap: Record<string, BookSourceBookItem[]> = {};
        for (const item of settled) {
          if (item.status === 'fulfilled' && item.value.books.length > 0) {
            nextMap[item.value.sourceId] = item.value.books;
          }
        }
        setCrossSourceRemoteMap(nextMap);
        setCrossSourceRemoteTag(cleanQuery);
      } finally {
        setRemoteSearching(false);
      }
      return;
    }

    if (!activeSourceId || !activeCatalog?.searchUrlTemplate) {
      return;
    }
    setRemoteSearching(true);
    try {
      const res = await searchBookSourceRemote(activeSourceId, cleanQuery);
      if (res) {
        setRemoteSearchBooks(res.books);
        setRemoteSearchQueryTag(cleanQuery);
      }
    } finally {
      setRemoteSearching(false);
    }
  };

  const openBookDetail = (
    book: BookSourceBookItem,
    sourceIdOverride?: string | null
  ) => {
    setSelectedBook(book);
    setSelectedBookSourceId(sourceIdOverride ?? activeSourceId);
    setDetailDescExpanded(false);
    setDetailTechExpanded(false);
    setDetailError(null);
    setDetailReadyBookId(null);
    setUpgradeFeedback(null);
    setRetryingPrivateCover(false);
    setOpeningChapterIndex(null);
    resetBookSourceDownloadStage();
  };

  const closeBookDetail = () => {
    if (
      addingToShelf ||
      startingDialogue ||
      usingPersonalNote ||
      upgradingStructure ||
      openingChapterIndex !== null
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

  // 点击漫画预览章节：在线漫画 (`format === 'comic'`) 零下载秒开流式阅读器；本地 CBZ 才走书架导入
  const handleSelectComicChapter = async (
    chapter: ComicPreviewChapterItem,
    index: number
  ) => {
    if (
      !selectedBook ||
      !selectedBookSource ||
      openingChapterIndex !== null ||
      addingToShelf ||
      startingDialogue ||
      usingPersonalNote ||
      upgradingStructure
    ) {
      return;
    }

    if (selectedBook.format === 'comic') {
      openOnlineComicReader(selectedBook, selectedBookSource.id, {
        chapterIndex: index,
        pageIndex: 0,
      });
      return;
    }

    setOpeningChapterIndex(index);
    setDetailError(null);
    try {
      let targetBookId =
        detailReadyBookId || selectedBookStatus?.importedBookId || null;
      if (!targetBookId) {
        const imported = await importBookFromBookSource({
          sourceId: selectedBookSource.id,
          book: selectedBook,
        });
        if (!imported.ok || !imported.bookId) {
          setDetailError(
            imported.message ||
              useAppStore.getState().bookSourceError ||
              `打开《${selectedBook.title}》失败，请检查网络或稍后重试。`
          );
          return;
        }
        targetBookId = imported.bookId;
      }

      const shelfBook =
        useAppStore
          .getState()
          .bookShelf.find((b) => b.id === targetBookId) ?? null;

      let matchedCardId: string | null = null;
      if (shelfBook) {
        const cleanChapId = chapter.id.trim();
        const cleanChapTitle = chapter.title.trim().toLowerCase();
        for (const ch of shelfBook.chapters) {
          for (const card of ch.cards) {
            if (
              cleanChapId &&
              (card.id.includes(cleanChapId) ||
                (card.rawSourceText && card.rawSourceText.includes(cleanChapId)))
            ) {
              matchedCardId = card.id;
              break;
            }
          }
          if (matchedCardId) break;
        }
        if (!matchedCardId && cleanChapTitle) {
          const byTitle = shelfBook.chapters.find(
            (ch) => ch.chapterTitle.trim().toLowerCase() === cleanChapTitle
          );
          if (byTitle?.cards[0]) {
            matchedCardId = byTitle.cards[0].id;
          }
        }
        if (!matchedCardId && shelfBook.chapters[index]?.cards[0]) {
          matchedCardId = shelfBook.chapters[index]!.cards[0]!.id;
        }
      }

      handleOpenBookReader(targetBookId, {
        chapterIndex: index,
        cardId: matchedCardId,
      });
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : '打开章节失败，请稍后重试。'
      );
    } finally {
      setOpeningChapterIndex(null);
    }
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
      upgradingStructure ||
      openingChapterIndex !== null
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
      upgradingStructure ||
      openingChapterIndex !== null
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
                book.coverColor
              );
              const coverAccent = resolveCoverAccentForColor(coverColor);
              const catLabel =
                categoryLabelMap.get(book.categoryId) ??
                DIMENSION_META[book.dimension].label;
              const topScenario = primaryScenarioByBookId.get(book.id) ?? null;
              const webCardAttrs =
                Platform.OS === 'web'
                  ? ({
                      dataSet: { dawnBookCard: '1' },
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
                      style={styles.coverTileTitle}
                      numberOfLines={2}
                    >
                      {book.title}
                    </Text>
                    <Text style={styles.coverTilePracticeCue} numberOfLines={1}>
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
            book.coverColor
          );
          const coverAccent = resolveCoverAccentForColor(coverColor);
          const catLabel =
            categoryLabelMap.get(book.categoryId) ??
            DIMENSION_META[book.dimension].label;
          const topScenario = !itemIsComic
            ? (primaryScenarioByBookId.get(book.id) ?? null)
            : null;

          return (
            <Pressable
              key={`${keyPrefix}-${book.id}`}
              onPress={() => openBookDetail(book)}
              accessibilityRole="button"
              accessibilityLabel={`查看《${book.title}》`}
              style={({ pressed }) => [
                styles.libraryListRow,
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
                  style={styles.libraryListTitle}
                  numberOfLines={1}
                >
                  {book.title}
                </Text>
                <Text style={styles.libraryListAuthor} numberOfLines={1}>
                  {book.author ? `${book.author} · ` : ''}
                  {catLabel}
                  {topScenario ? ` · 练：${topScenario.tag}` : ''}
                </Text>
                {book.description ? (
                  <Text style={styles.libraryListDesc} numberOfLines={2}>
                    {book.description}
                  </Text>
                ) : null}
                <View style={styles.libraryListChipRow}>
                  {itemIsComic && comicMeta?.modeLabel ? (
                    <View style={styles.libraryListChipComic}>
                      <Text style={styles.libraryListChipComicText}>
                        {comicMeta.modeLabel}
                      </Text>
                    </View>
                  ) : null}
                  {itemIsComic && comicMeta?.languageLabel ? (
                    <View style={styles.libraryListChipMuted}>
                      <Text style={styles.libraryListChipMutedText}>
                        {comicMeta.languageLabel}
                      </Text>
                    </View>
                  ) : null}
                  {itemIsComic && comicMeta?.statusLabel ? (
                    <View style={styles.libraryListChipMuted}>
                      <Text style={styles.libraryListChipMutedText}>
                        {comicMeta.statusLabel}
                      </Text>
                    </View>
                  ) : !itemIsComic ? (
                    <View style={styles.libraryListChipMuted}>
                      <Text style={styles.libraryListChipMutedText}>
                        {book.format.toUpperCase()}
                        {book.sizeBytes > 0
                          ? ` · ${formatFileSize(book.sizeBytes)}`
                          : ''}
                      </Text>
                    </View>
                  ) : null}
                  {isImportedOriginal ? (
                    <View style={styles.libraryListChipShelved}>
                      <Text style={styles.libraryListChipShelvedText}>
                        {itemIsComic ? '已追更' : '已在书架'}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <ChevronIcon size={14} color="#8A928E" />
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
      openingChapterIndex !== null ||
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

  return (
    <View style={styles.root}>
      {/* 2A1 随主推书变幻的朝霞氛围光晕 + 宣纸细点肌理 */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web'
            ? ({
                backgroundImage: `radial-gradient(ellipse 88% 44% at 50% 48%, rgba(255,176,120,0.12) 0%, transparent 68%), radial-gradient(ellipse 94% 50% at 10% 4%, ${leadAuraRgba} 0%, transparent 66%)`,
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
          {/* 1. Store 2.0 三频道顶部栏：「图书」｜「漫画」｜「影视」分段切换 + 数量胶囊 + 管理源/搜索 */}
          <View style={[styles.topBar, isWide && styles.topBarWide]}>
            <View style={styles.topBarTitleGroup}>
              <View
                style={styles.channelSegmentTrack}
                accessibilityRole="tablist"
              >
                <Pressable
                  onPress={() => handleSwitchChannel('book')}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: activeChannel === 'book' }}
                  accessibilityLabel="切换到图书频道"
                  style={({ pressed }) => [
                    styles.channelSegmentBtn,
                    isCompact && styles.channelSegmentBtnCompact,
                    activeChannel === 'book' && styles.channelSegmentBtnBookActive,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.channelSegmentText,
                      activeChannel === 'book' && styles.channelSegmentTextActive,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    图书
                  </Text>
                  {bookChannelSources.length > 0 ? (
                    <View
                      style={[
                        styles.channelCountBadge,
                        activeChannel === 'book' && styles.channelCountBadgeActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.channelCountBadgeText,
                          activeChannel === 'book' && styles.channelCountBadgeTextActive,
                        ]}
                      >
                        {bookChannelSources.length}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>

                <Pressable
                  onPress={() => handleSwitchChannel('comic')}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isComicChannel }}
                  accessibilityLabel="切换到漫画频道"
                  style={({ pressed }) => [
                    styles.channelSegmentBtn,
                    isCompact && styles.channelSegmentBtnCompact,
                    isComicChannel && styles.channelSegmentBtnComicActive,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.channelSegmentText,
                      isComicChannel && styles.channelSegmentTextActive,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    漫画
                  </Text>
                  {comicChannelSources.length > 0 ? (
                    <View
                      style={[
                        styles.channelCountBadge,
                        isComicChannel && styles.channelCountBadgeActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.channelCountBadgeText,
                          isComicChannel && styles.channelCountBadgeTextActive,
                        ]}
                      >
                        {comicChannelSources.length}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>

                <Pressable
                  onPress={() => handleSwitchChannel('video')}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isVideoChannel }}
                  accessibilityLabel="切换到影视频道"
                  style={({ pressed }) => [
                    styles.channelSegmentBtn,
                    isCompact && styles.channelSegmentBtnCompact,
                    isVideoChannel && styles.channelSegmentBtnComicActive,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.channelSegmentText,
                      isVideoChannel && styles.channelSegmentTextActive,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    影视
                  </Text>
                  {videoChannelSources.length > 0 ? (
                    <View
                      style={[
                        styles.channelCountBadge,
                        isVideoChannel && styles.channelCountBadgeActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.channelCountBadgeText,
                          isVideoChannel && styles.channelCountBadgeTextActive,
                        ]}
                      >
                        {videoChannelSources.length}
                      </Text>
                    </View>
                  ) : null}
                </Pressable>
              </View>

              {!isCompact && (isVideoChannel ? activeVideoData : activeCatalog) ? (
                <View
                  style={[
                    styles.bookCountPill,
                    (isComicChannel || isVideoChannel) && styles.bookCountPillComic,
                  ]}
                >
                  <Text
                    style={[
                      styles.bookCountPillText,
                      (isComicChannel || isVideoChannel) &&
                        styles.bookCountPillTextComic,
                    ]}
                  >
                    {isVideoChannel && activeVideoData
                      ? activeVideoData.nextPage !== null
                        ? `${activeVideoData.items.length}+ 部`
                        : `${activeVideoData.items.length} 部`
                      : activeCatalog?.nextPageUrl
                        ? activeCatalog.totalResults &&
                          activeCatalog.totalResults > activeCatalog.books.length
                          ? `${activeCatalog.books.length}/${activeCatalog.totalResults}${isComicChannel ? '部' : '本'}`
                          : `${activeCatalog.books.length}+ ${isComicChannel ? '部' : '本'}`
                        : `${activeCatalog?.books.length ?? 0} ${isComicChannel ? '部' : '本'}`}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.topBarRightActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  isVideoChannel
                    ? '管理片源'
                    : isComicChannel
                      ? '管理漫源'
                      : '管理书源'
                }
                hitSlop={5}
                style={({ pressed }) => [
                  styles.topBackFeaturedBtn,
                  pressed && styles.tactilePressed,
                ]}
                onPress={() =>
                  router.push(
                    (isVideoChannel
                      ? '/settings?section=books&sourceTab=video'
                      : isComicChannel
                        ? '/settings?section=books&sourceTab=comic'
                        : '/settings?section=books') as Href
                  )
                }
              >
                <Text style={styles.topBackFeaturedText}>
                  {isVideoChannel
                    ? '管理片源'
                    : isComicChannel
                      ? '管理漫源'
                      : '管理书源'}
                </Text>
              </Pressable>

              {(isVideoChannel
                ? videoChannelSources.length > 0
                : Boolean(activeCatalog) || activeChannelSources.length > 0) ? (
                <Pressable
                  onPress={() => setSearchOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isVideoChannel
                      ? '搜索影视'
                      : isComicChannel
                        ? '搜索漫画'
                        : '搜索书城'
                  }
                  style={({ pressed }) => [
                    styles.searchCircleBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <SearchIcon size={15} color="#3A433E" />
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* 1A. 横向书源/漫源/片源快捷切换条 + 「＋ 发现源」入口 */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.sourceStripContent}
            style={styles.sourceStripScroll}
          >
            {isVideoChannel
              ? videoChannelSources.map((src) => {
                  const isCurrent = src.id === activeVideoSourceId;
                  const count = videoCatalogCache[`${src.id}::`]?.items.length;
                  return (
                    <Pressable
                      key={src.id}
                      onPress={() => handleSelectChannelSource(src.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isCurrent }}
                      accessibilityLabel={`切换到片源：${src.name}`}
                      style={({ pressed }) => [
                        styles.sourceQuickPill,
                        isCurrent && styles.sourceQuickPillActiveComic,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.sourceQuickPillText,
                          isCurrent && styles.sourceQuickPillTextActiveComic,
                          WEB_NOWRAP_STYLE,
                        ]}
                        numberOfLines={1}
                      >
                        {src.name}
                        {src.videoProtocol === 'm3u_iptv' ? ' · 直播' : ''}
                        {src.videoQuality === 'premium' ? ' · 优质' : src.videoQuality === 'hd' ? ' · 高清' : ''}
                        {src.adult ? ' · 18+' : ''}
                        {typeof count === 'number' && count > 0 ? ` (${count})` : ''}
                      </Text>
                    </Pressable>
                  );
                })
              : activeChannelSources.map((src) => {
                  const isCurrent = src.id === activeSourceId;
                  const sourceName = isAdultCuratedSource(src) ? `${src.name} · 18+` : src.name;
                  const count = bookSourceCatalogs[src.id]?.catalog?.books.length;
                  return (
                    <Pressable
                      key={src.id}
                      onPress={() => handleSelectChannelSource(src.id)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isCurrent }}
                      accessibilityLabel={`切换到${isComicChannel ? '漫源' : '书源'}：${sourceName}`}
                      style={({ pressed }) => [
                        styles.sourceQuickPill,
                        isCurrent &&
                          (isComicChannel
                            ? styles.sourceQuickPillActiveComic
                            : styles.sourceQuickPillActiveBook),
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.sourceQuickPillText,
                          isCurrent &&
                            (isComicChannel
                              ? styles.sourceQuickPillTextActiveComic
                              : styles.sourceQuickPillTextActive),
                          WEB_NOWRAP_STYLE,
                        ]}
                        numberOfLines={1}
                      >
                        {sourceName}
                        {typeof count === 'number' && count > 0 ? ` · ${count}` : ''}
                      </Text>
                    </Pressable>
                  );
                })}

            <Pressable
              onPress={() => setSourceMarketOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={
                isVideoChannel
                  ? '发现更多影视片源'
                  : isComicChannel
                    ? '发现更多漫画源'
                    : '发现更多书源'
              }
              style={({ pressed }) => [
                styles.discoverSourcePill,
                (isComicChannel || isVideoChannel) &&
                  styles.discoverSourcePillComic,
                pressed && styles.tactilePressed,
              ]}
            >
              <PlusIcon
                size={12}
                color={isComicChannel || isVideoChannel ? COMIC_SLATE : INK_GREEN}
                strokeWidth={2.3}
              />
              <Text
                style={[
                  styles.discoverSourcePillText,
                  (isComicChannel || isVideoChannel) &&
                    styles.discoverSourcePillTextComic,
                  WEB_NOWRAP_STYLE,
                ]}
              >
                {isVideoChannel
                  ? '发现片源'
                  : isComicChannel
                    ? '发现漫源'
                    : '发现书源'}
              </Text>
            </Pressable>
          </ScrollView>

          {/* 1B-Video. 影视频道「继续观看」丝绒续播带 */}
          {isVideoChannel && videoContinueWatchingRecord ? (
            <View style={styles.videoResumeCard}>
              <View style={styles.resumeMainRow}>
                <VideoPosterCover
                  width={28}
                  height={40}
                  posterUrl={videoContinueWatchingRecord.record.posterUrl}
                  title={videoContinueWatchingRecord.record.title}
                  rating={videoContinueWatchingRecord.record.rating}
                  borderRadius={6}
                  compact
                />
                <View style={styles.resumeCopyCol}>
                  <View style={styles.resumeKickerRow}>
                    <View style={styles.videoResumeDot} />
                    <Text style={styles.videoResumeKickerText} numberOfLines={1}>
                      上次看到 ·{' '}
                      {videoContinueWatchingRecord.record.episodeTitle ||
                        `第 ${videoContinueWatchingRecord.record.episodeIndex + 1} 集`}
                      {videoContinueWatchingRecord.record.positionSec > 5
                        ? ` ${formatWatchSecShort(videoContinueWatchingRecord.record.positionSec)}`
                        : ''}
                    </Text>
                  </View>
                  <Text style={styles.videoResumeTitle} numberOfLines={1}>
                    《{videoContinueWatchingRecord.record.title}》
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={() => void handleContinueVideoWatch()}
                disabled={resumingVideoWatch}
                accessibilityRole="button"
                accessibilityLabel={`继续播放 ${videoContinueWatchingRecord.record.title}`}
                style={({ pressed }) => [
                  styles.videoResumeBtn,
                  pressed && styles.tactilePressed,
                ]}
              >
                {resumingVideoWatch ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <View style={styles.resumePrimaryBtnInner}>
                    <Text
                      style={[styles.resumePrimaryBtnText, WEB_NOWRAP_STYLE]}
                    >
                      继续播放
                    </Text>
                    <ChevronIcon size={11} color="#FFFFFF" />
                  </View>
                )}
              </Pressable>
            </View>
          ) : null}

          {/* 1B-Comic. 漫画频道「上次追到」零下载秒开续看带 */}
          {isComicChannel && comicContinueReadingRecord ? (
            <View style={styles.videoResumeCard}>
              <View style={styles.resumeMainRow}>
                <ComicPosterCover
                  width={28}
                  height={40}
                  coverUri={comicContinueReadingRecord.record.coverUrl}
                  title={comicContinueReadingRecord.record.title}
                  readingHint={comicContinueReadingRecord.record.comicReadingHint}
                  borderRadius={6}
                  compact
                />
                <View style={styles.resumeCopyCol}>
                  <View style={styles.resumeKickerRow}>
                    <View style={styles.videoResumeDot} />
                    <Text style={styles.videoResumeKickerText} numberOfLines={1}>
                      上次追到 ·{' '}
                      {comicContinueReadingRecord.record.chapterTitle ||
                        `第 ${comicContinueReadingRecord.record.chapterIndex + 1} 话`}{' '}
                      第 {comicContinueReadingRecord.record.pageIndex + 1} 页
                    </Text>
                  </View>
                  <Text style={styles.videoResumeTitle} numberOfLines={1}>
                    《{comicContinueReadingRecord.record.title}》
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={handleContinueOnlineComic}
                accessibilityRole="button"
                accessibilityLabel={`继续追漫 ${comicContinueReadingRecord.record.title}`}
                style={({ pressed }) => [
                  styles.videoResumeBtn,
                  pressed && styles.tactilePressed,
                ]}
              >
                <View style={styles.resumePrimaryBtnInner}>
                  <Text
                    style={[styles.resumePrimaryBtnText, WEB_NOWRAP_STYLE]}
                  >
                    继续追漫
                  </Text>
                  <ChevronIcon size={11} color="#FFFFFF" />
                </View>
              </Pressable>
            </View>
          ) : null}

          {/* 1B. 2A1 精修轻薄丝绒续聊带（仅图书频道保留，避免打扰纯漫画/影视浏览） */}
          {activeChannel === 'book' && lastResumeInfo ? (
            <View style={styles.resumeStripCard}>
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
                      style={styles.resumeBreathDot}
                    />
                    <Text style={styles.resumeKickerText} numberOfLines={1}>
                      {lastResumeInfo.origin === 'active' ? '正在通话' : lastResumeInfo.origin === 'reading' ? '上次读到' : '上次聊到'} ·{' '}
                      {lastResumeInfo.chapterTitle.trim() ===
                      lastResumeInfo.book.title.trim()
                        ? '第 1 章'
                        : lastResumeInfo.chapterTitle}
                    </Text>
                  </View>
                  <Text
                    {...DAWN_SERIF_WEB_ATTR}
                    style={styles.resumeBookTitle}
                    numberOfLines={1}
                  >
                    《{lastResumeInfo.book.title}》
                  </Text>
                </View>
              </View>

              <Pressable
                onPress={() => void handleContinueLastChat()}
                disabled={resumingLastChat}
                accessibilityRole="button"
                accessibilityLabel={`${lastResumeInfo.origin === 'active' ? '回到通话' : lastResumeInfo.origin === 'reading' ? '聊这节' : '继续聊'}《${lastResumeInfo.book.title}》`}
                style={({ pressed }) => [
                  styles.resumePrimaryBtn,
                  pressed && styles.tactilePressed,
                ]}
              >
                {resumingLastChat ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <View style={styles.resumePrimaryBtnInner}>
                    <Text
                      style={[styles.resumePrimaryBtnText, WEB_NOWRAP_STYLE]}
                    >
                      {lastResumeInfo.origin === 'active' ? '回通话' : lastResumeInfo.origin === 'reading' ? '聊这节' : '继续聊'}
                    </Text>
                    <ChevronIcon size={11} color="#FFFFFF" />
                  </View>
                )}
              </Pressable>
            </View>
          ) : null}

          {/* 2. 分类胶囊条：图书/漫画使用 activeCatalog.categories；影视使用真实影视源 categories */}
          {isVideoChannel ? (
            visibleVideoCategories.length > 0 && resolvedActiveVideoSource ? (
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
                  onPress={() => setVideoCategoryId(null)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: videoCategoryId === null }}
                  style={({ pressed }) => [
                    styles.categoryPill,
                    videoCategoryId === null && styles.categoryPillActiveComic,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.categoryPillText,
                      videoCategoryId === null && styles.categoryPillTextActive,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    影视精选
                  </Text>
                </Pressable>

                {visibleVideoCategories.map((cat) => {
                  const active = videoCategoryId === cat.id;
                  return (
                    <Pressable
                      key={cat.id}
                      onPress={() => setVideoCategoryId(cat.id)}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      style={({ pressed }) => [
                        styles.categoryPill,
                        active && styles.categoryPillActiveComic,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.categoryPillText,
                          active && styles.categoryPillTextActive,
                          WEB_NOWRAP_STYLE,
                        ]}
                      >
                        {cat.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : null
          ) : categories.length > 0 && activeCatalog ? (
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
                onPress={() => setActiveTabId(FEATURED_TAB_ID)}
                accessibilityRole="tab"
                accessibilityState={{ selected: activeTabId === FEATURED_TAB_ID }}
                style={({ pressed }) => [
                  styles.categoryPill,
                  activeTabId === FEATURED_TAB_ID &&
                    (isComicChannel
                      ? styles.categoryPillActiveComic
                      : styles.categoryPillActive),
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text
                  style={[
                    styles.categoryPillText,
                    activeTabId === FEATURED_TAB_ID &&
                      styles.categoryPillTextActive,
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  {isComicChannel ? '追漫精选' : '精选'}
                </Text>
              </Pressable>

              {categories.map((cat) => {
                const active = activeTabId === cat.id;
                return (
                  <Pressable
                    key={cat.id}
                    onPress={() => setActiveTabId(cat.id)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    style={({ pressed }) => [
                      styles.categoryPill,
                      active &&
                        (isComicChannel
                          ? styles.categoryPillActiveComic
                          : styles.categoryPillActive),
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.categoryPillText,
                        active && styles.categoryPillTextActive,
                        WEB_NOWRAP_STYLE,
                      ]}
                    >
                      {cat.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {/* 3. 主体内容区：影视完整频道 / 漫画空源引导 / 加载态 / 空书源态 / Store 2.0 发现页 / 分类页 */}
          {isVideoChannel ? (
            videoChannelSources.length === 0 ? (
              <View style={styles.comicOnboardCard}>
                <View style={styles.comicOnboardHeader}>
                  <View style={styles.comicOnboardEyebrowPill}>
                    <CompassIcon size={12} color="#F2C879" />
                    <Text style={styles.comicOnboardEyebrowText}>
                      在线影院 · 点播剧集 &amp; 公开直播
                    </Text>
                  </View>
                  <Text style={styles.comicOnboardTitle}>
                    一键启用精选影视片源
                  </Text>
                  <Text style={styles.comicOnboardSub}>
                    选择下方任一已验证免费点播或公开电视直播源，即可在书城内直接浏览海报、选集播放并自动记忆观看进度。
                  </Text>
                </View>

                <View style={styles.comicOnboardPresetList}>
                  {videoOnboardingPresets.map((preset) => {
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
                    onPress={() => setSourceMarketOpen(true)}
                    accessibilityRole="button"
                    accessibilityLabel="浏览全部精选片源"
                    style={({ pressed }) => [
                      styles.comicOnboardMarketBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={styles.comicOnboardMarketBtnText}>
                      浏览全部精选片源
                    </Text>
                    <ChevronIcon size={13} color="#D8F2E6" />
                  </Pressable>
                </View>
              </View>
            ) : !activeVideoData ? (
              videoLoading ? (
                <PaperCard style={styles.stateCard}>
                  <ActivityIndicator size="small" color={COMIC_SLATE} />
                  <Text {...DAWN_SERIF_WEB_ATTR} style={styles.stateTitle}>
                    正在加载影视海报与片单…
                  </Text>
                  <Text style={styles.stateSub}>
                    稍等片刻，在线点播与高清直播片单即将呈现。
                  </Text>
                </PaperCard>
              ) : (
                <PaperCard style={styles.stateCard}>
                  <BookIcon size={28} color={COMIC_SLATE} />
                  <Text {...DAWN_SERIF_WEB_ATTR} style={styles.stateTitle}>
                    片源暂时无法连接
                  </Text>
                  <Text style={styles.stateSub}>
                    {videoError || '请检查网络后重试，或点击「发现片源」切换其他快速源。'}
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
                      onPress={() => setVideoRefreshSeq((v) => v + 1)}
                    />
                    <SecondaryButton
                      label="发现其他片源"
                      fullWidth={false}
                      onPress={() => setSourceMarketOpen(true)}
                    />
                  </View>
                </PaperCard>
              )
            ) : (
              <View style={styles.mainStack}>
                {/* 影视精选发现模块（仅在「影视精选」默认 tab 展示） */}
                {videoCategoryId === null ? (
                  <>
                    {videoHeroItems.length > 0 ? (
                      <StoreHeroCarousel
                        items={videoHeroItems}
                        variant="comic"
                        primaryLabel="立即播放"
                        detailLabel="详情"
                        onPrimaryPress={(item) => {
                          const target = videoByIdMap.get(item.id);
                          if (target) openVideoDetail(target);
                        }}
                        onDetailPress={(item) => {
                          const target = videoByIdMap.get(item.id);
                          if (target) openVideoDetail(target);
                        }}
                      />
                    ) : null}

                    <StoreQuickLinksBar items={quickLinkItems} variant="comic" />

                    {videoShelves.length > 0 ? (
                      <View
                        style={styles.shelvesGroupStack}
                        onLayout={(e) => {
                          shelvesYRef.current = e.nativeEvent.layout.y;
                        }}
                      >
                        {videoShelves.map((shelf) => (
                          <StoreHorizontalShelf
                            key={shelf.id}
                            title={shelf.title}
                            subtitle={shelf.subtitle}
                            badge={shelf.badge}
                            seeAllLabel="全部"
                            onSeeAll={() => scrollToSection('library')}
                            items={shelf.items}
                            keyExtractor={(item) => `${shelf.id}-${item.id}`}
                            itemGap={12}
                            renderItem={(video) => (
                              <VideoPosterCard
                                video={video}
                                width={isWide ? 142 : 124}
                                watchRecord={activeVideoWatchById.get(video.id) ?? null}
                                onPress={() => openVideoDetail(video)}
                              />
                            )}
                          />
                        ))}
                      </View>
                    ) : null}

                    {videoRankingEntries.length > 0 ? (
                      <View
                        onLayout={(e) => {
                          rankingsYRef.current = e.nativeEvent.layout.y;
                        }}
                      >
                        <StoreRankingBoard
                          title="热播片单 TOP 9"
                          subtitle="精选高画质与热门更新影片"
                          entries={videoRankingEntries}
                          variant="book"
                          seeAllLabel="全部片库"
                          onSeeAll={() => scrollToSection('library')}
                          onPressItem={(entry) => {
                            const target = videoByIdMap.get(entry.book.id);
                            if (target) openVideoDetail(target);
                          }}
                          renderBookMiniCover={(entry, w, h) => {
                            const target = videoByIdMap.get(entry.book.id);
                            return (
                              <VideoPosterCover
                                width={w}
                                height={Math.max(h, Math.round(w * 1.48))}
                                posterUrl={target?.posterUrl ?? entry.coverUri ?? null}
                                title={entry.book.title}
                                category={target?.category}
                                rating={target?.rating}
                                isLive={target?.isLive}
                                borderRadius={7}
                                compact
                              />
                            );
                          }}
                        />
                      </View>
                    ) : null}
                  </>
                ) : null}

                {/* 全部片库 / 当前分类片库 + 筛选排序条 + 24 条渐进渲染 + 无限分页 */}
                <View
                  style={styles.sectionBlock}
                  onLayout={(e) => {
                    libraryYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  <View style={styles.sectionHeaderRow}>
                    <View style={styles.sectionTitleCopy}>
                      <Text {...DAWN_SERIF_WEB_ATTR} style={styles.sectionTitle}>
                        {videoCategoryId === null
                          ? `全部片库（${activeVideoData.items.length} 部）`
                          : `${
                              visibleVideoCategories.find((c) => c.id === videoCategoryId)
                                ?.label ?? '分类片单'
                            }（${activeVideoData.items.length} 部）`}
                      </Text>
                      <Text style={styles.sectionSub} numberOfLines={1}>
                        点击海报直接在线播放与选集，下滑自动续载下一页
                      </Text>
                    </View>
                  </View>

                  {/* 影视筛选与排序条 + 网格/列表切换 */}
                  <View style={styles.videoFilterBar}>
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.videoFilterChipRow}
                    >
                      <Pressable
                        onPress={() =>
                          setVideoFilterState((prev) => ({
                            ...prev,
                            hasPosterOnly: !prev.hasPosterOnly,
                          }))
                        }
                        accessibilityRole="button"
                        accessibilityState={{ selected: videoFilterState.hasPosterOnly }}
                        style={({ pressed }) => [
                          styles.videoFilterChip,
                          videoFilterState.hasPosterOnly && styles.videoFilterChipActive,
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.videoFilterChipText,
                            videoFilterState.hasPosterOnly &&
                              styles.videoFilterChipTextActive,
                          ]}
                        >
                          仅看有海报
                        </Text>
                      </Pressable>

                      {(
                        [
                          { key: 'all', label: '全部状态' },
                          { key: 'hd', label: '高清/HD' },
                          { key: 'updating', label: '更新中' },
                        ] as const
                      ).map((opt) => {
                        const active = videoFilterState.remarksMode === opt.key;
                        return (
                          <Pressable
                            key={opt.key}
                            onPress={() =>
                              setVideoFilterState((prev) => ({
                                ...prev,
                                remarksMode: opt.key,
                              }))
                            }
                            accessibilityRole="button"
                            accessibilityState={{ selected: active }}
                            style={({ pressed }) => [
                              styles.videoFilterChip,
                              active && styles.videoFilterChipActive,
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.videoFilterChipText,
                                active && styles.videoFilterChipTextActive,
                              ]}
                            >
                              {opt.label}
                            </Text>
                          </Pressable>
                        );
                      })}

                      {availableVideoYears.length > 0 ? (
                        <>
                          <Pressable
                            onPress={() =>
                              setVideoFilterState((prev) => ({ ...prev, year: 'all' }))
                            }
                            accessibilityRole="button"
                            accessibilityState={{
                              selected: videoFilterState.year === 'all',
                            }}
                            style={({ pressed }) => [
                              styles.videoFilterChip,
                              videoFilterState.year === 'all' &&
                                styles.videoFilterChipActive,
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            <Text
                              style={[
                                styles.videoFilterChipText,
                                videoFilterState.year === 'all' &&
                                  styles.videoFilterChipTextActive,
                              ]}
                            >
                              全部年份
                            </Text>
                          </Pressable>
                          {availableVideoYears.map((yr) => {
                            const active = videoFilterState.year === yr;
                            return (
                              <Pressable
                                key={yr}
                                onPress={() =>
                                  setVideoFilterState((prev) => ({
                                    ...prev,
                                    year: active ? 'all' : yr,
                                  }))
                                }
                                accessibilityRole="button"
                                accessibilityState={{ selected: active }}
                                style={({ pressed }) => [
                                  styles.videoFilterChip,
                                  active && styles.videoFilterChipActive,
                                  pressed && styles.tactilePressed,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.videoFilterChipText,
                                    active && styles.videoFilterChipTextActive,
                                  ]}
                                >
                                  {yr}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </>
                      ) : null}
                    </ScrollView>

                    <View style={styles.videoFilterBottomRow}>
                      <View style={styles.videoSortGroup}>
                        {(
                          [
                            { key: 'default', label: '默认' },
                            { key: 'year', label: '年份' },
                            { key: 'title', label: '片名' },
                          ] as const
                        ).map((sopt) => {
                          const active = videoFilterState.sortBy === sopt.key;
                          return (
                            <Pressable
                              key={sopt.key}
                              onPress={() =>
                                setVideoFilterState((prev) => ({
                                  ...prev,
                                  sortBy: sopt.key,
                                }))
                              }
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              style={({ pressed }) => [
                                styles.videoSortPill,
                                active && styles.videoSortPillActive,
                                pressed && styles.tactilePressed,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.videoSortPillText,
                                  active && styles.videoSortPillTextActive,
                                ]}
                              >
                                {sopt.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                        <Text style={styles.videoFilterCountText}>
                          {filteredVideoItems.length} 部
                        </Text>
                      </View>

                      <View style={styles.videoViewModeGroup}>
                        <Pressable
                          onPress={() => setLibraryViewMode('grid')}
                          accessibilityRole="button"
                          accessibilityState={{ selected: libraryViewMode === 'grid' }}
                          style={[
                            styles.videoViewModeBtn,
                            libraryViewMode === 'grid' && styles.videoViewModeBtnActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.videoViewModeText,
                              libraryViewMode === 'grid' &&
                                styles.videoViewModeTextActive,
                            ]}
                          >
                            网格
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => setLibraryViewMode('list')}
                          accessibilityRole="button"
                          accessibilityState={{ selected: libraryViewMode === 'list' }}
                          style={[
                            styles.videoViewModeBtn,
                            libraryViewMode === 'list' && styles.videoViewModeBtnActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.videoViewModeText,
                              libraryViewMode === 'list' &&
                                styles.videoViewModeTextActive,
                            ]}
                          >
                            列表
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>

                  {filteredVideoItems.length === 0 ? (
                    <PaperCard style={styles.filterEmptyCard}>
                      <Text style={styles.filterEmptyTitle}>
                        当前筛选条件下暂无影片
                      </Text>
                      <Pressable
                        onPress={() => setVideoFilterState(DEFAULT_VIDEO_FILTER_STATE)}
                        accessibilityRole="button"
                        accessibilityLabel="重置影视筛选条件"
                        style={({ pressed }) => [
                          styles.filterResetBtn,
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <Text style={styles.filterResetBtnText}>重置筛选</Text>
                      </Pressable>
                    </PaperCard>
                  ) : libraryViewMode === 'grid' ? (
                    <View style={styles.coverGridStack}>
                      {visibleVideoRows.map((row, rowIdx) => (
                        <View
                          key={`vrow-${rowIdx}`}
                          style={[
                            styles.coverGridRow,
                            isCompact && styles.coverGridRowCompact,
                          ]}
                        >
                          {row.map((video) => (
                            <View key={video.id} style={styles.coverGridCell}>
                              <VideoPosterCard
                                video={video}
                                width={comicGridWidth}
                                watchRecord={activeVideoWatchById.get(video.id) ?? null}
                                onPress={() => openVideoDetail(video)}
                              />
                            </View>
                          ))}
                          {row.length < gridColumns
                            ? Array.from({ length: gridColumns - row.length }).map(
                                (_, fillerIdx) => (
                                  <View
                                    key={`vfiller-${rowIdx}-${fillerIdx}`}
                                    style={styles.coverGridCell}
                                  />
                                )
                              )
                            : null}
                        </View>
                      ))}
                    </View>
                  ) : (
                    <View style={styles.libraryListStack}>
                      {visibleVideoItems.map((video) => (
                        <VideoListRow
                          key={`vlist-${video.id}`}
                          video={video}
                          watchRecord={activeVideoWatchById.get(video.id) ?? null}
                          onPress={() => openVideoDetail(video)}
                        />
                      ))}
                    </View>
                  )}

                  {renderedLibraryCount < filteredVideoItems.length ? (
                    <Pressable
                      onPress={() =>
                        setRenderedLibraryCount((prev) =>
                          Math.min(
                            filteredVideoItems.length,
                            prev + STORE_RENDER_BATCH_SIZE
                          )
                        )
                      }
                      accessibilityRole="button"
                      accessibilityLabel="展开更多影片"
                      style={({ pressed }) => [
                        styles.loadMoreBtn,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text style={styles.loadMoreText}>
                        展开更多（已显示{' '}
                        {Math.min(renderedLibraryCount, filteredVideoItems.length)} /{' '}
                        {filteredVideoItems.length} 部，下滑自动加载）
                      </Text>
                    </Pressable>
                  ) : null}

                  {activeVideoData.nextPage !== null ? (
                    <Pressable
                      onPress={() => void handleLoadMoreVideoPage()}
                      disabled={videoLoadingMore}
                      accessibilityRole="button"
                      accessibilityLabel="继续加载下一页影片"
                      style={({ pressed }) => [
                        styles.loadMoreBtn,
                        styles.loadMoreRemoteBtn,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      {videoLoadingMore ? (
                        <View style={styles.loadMoreRemoteInner}>
                          <ActivityIndicator size="small" color={INK_GREEN} />
                          <Text style={styles.loadMoreRemoteText}>
                            正在加载下一页片单…
                          </Text>
                        </View>
                      ) : (
                        <Text style={styles.loadMoreRemoteText}>
                          继续加载下一页（已载入 {activeVideoData.items.length}{' '}
                          部，下滑自动续载）
                        </Text>
                      )}
                    </Pressable>
                  ) : null}
                </View>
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
                  选择下方任意免费公开漫源即可立即浏览封面与章节，在线按需加载原图，几乎不占本机空间。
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
                  onPress={() => setSourceMarketOpen(true)}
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
              <PaperCard style={styles.stateCard}>
                <ActivityIndicator
                  size="small"
                  color={isComicChannel ? COMIC_SLATE : INK_GREEN}
                />
                <Text {...DAWN_SERIF_WEB_ATTR} style={styles.stateTitle}>
                  {isComicChannel ? '正在加载漫画封面与目录…' : '正在整理书架与封面…'}
                </Text>
                <Text style={styles.stateSub}>
                  {isComicChannel
                    ? '稍等片刻，在线海报与连载榜单即将呈现。'
                    : '稍等片刻，真实书封与分类书目即将呈现。'}
                </Text>
              </PaperCard>
            ) : (
              <PaperCard style={styles.stateCard}>
                <BookIcon
                  size={28}
                  color={isComicChannel ? COMIC_SLATE : INK_GREEN}
                />
                <Text {...DAWN_SERIF_WEB_ATTR} style={styles.stateTitle}>
                  {resolvedActiveSource
                    ? isComicChannel
                      ? '漫源暂时无法连接'
                      : '书源暂时无法连接'
                    : '连接你的在线书源'}
                </Text>
                <Text style={styles.stateSub}>
                  {resolvedActiveSource
                    ? '请检查网络或源地址后重试，也可以在发现源里一键切换其他可用源。'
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
                      onPress={() => setSourceMarketOpen(true)}
                    />
                  )}
                  <SecondaryButton
                    label={resolvedActiveSource ? '换一个可用源' : '导入本地图书'}
                    fullWidth={false}
                    onPress={() => {
                      if (resolvedActiveSource) {
                        setSourceMarketOpen(true);
                      } else {
                        router.push('/(tabs)/knowledge?openImport=1' as Href);
                      }
                    }}
                  />
                </View>
              </PaperCard>
            )
          ) : activeTabId === FEATURED_TAB_ID ? (
            <View style={styles.mainStack}>
              {/* 3A. Store 2.0 Hero 轮播 */}
              {heroCarouselItems.length > 0 ? (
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
                      if (item.book.format === 'comic') {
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
              <StoreQuickLinksBar
                items={quickLinkItems}
                variant={isComicChannel ? 'comic' : 'book'}
              />

              {/* 3C. 主题横向书架 / 漫架 */}
              {curatedShelves.length > 0 ? (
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
                          book.coverColor
                        );
                        const coverAccent = resolveCoverAccentForColor(coverColor);
                        const topScenario =
                          primaryScenarioByBookId.get(book.id) ?? null;
                        const shelfBookW = isWide ? 114 : 100;
                        return (
                          <Pressable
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
                                style={styles.shelfBookTitle}
                                numberOfLines={2}
                              >
                                {book.title}
                              </Text>
                              <Text
                                style={styles.shelfBookCue}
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
              {rankingCardEntries.length > 0 ? (
                <View
                  onLayout={(e) => {
                    rankingsYRef.current = e.nativeEvent.layout.y;
                  }}
                >
                  <StoreRankingBoard
                    title={isComicChannel ? '追漫热榜 TOP 9' : '人气精读榜 TOP 9'}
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
                              entry.book.coverColor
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
              <View
                style={styles.sectionBlock}
                onLayout={(e) => {
                  libraryYRef.current = e.nativeEvent.layout.y;
                }}
              >
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionTitleCopy}>
                    <Text {...DAWN_SERIF_WEB_ATTR} style={styles.sectionTitle}>
                      {isComicChannel
                        ? `全部漫画（${activeCatalog.books.length} 部）`
                        : `全部书库（${activeCatalog.books.length} 本）`}
                    </Text>
                    <Text style={styles.sectionSub} numberOfLines={1}>
                      {isComicChannel
                        ? '支持按条漫/日漫/追更状态筛选，下滑自动续载下一页'
                        : '支持按入架状态与格式筛选，点击封面开始阅读或对话'}
                    </Text>
                  </View>
                </View>

                <StoreFilterSortBar
                  variant={isComicChannel ? 'comic' : 'book'}
                  filter={filterState}
                  onChangeFilter={setFilterState}
                  viewMode={libraryViewMode}
                  onChangeViewMode={setLibraryViewMode}
                  totalCount={rankedFeaturedPool.length}
                  filteredCount={filteredLibraryBooks.length}
                  availableFormats={availableFormatsInCatalog}
                  availableComicHints={
                    isComicChannel ? availableComicHintsInCatalog : undefined
                  }
                />

                {filteredLibraryBooks.length === 0 ? (
                  <PaperCard style={styles.filterEmptyCard}>
                    <Text style={styles.filterEmptyTitle}>
                      当前筛选条件下暂无{isComicChannel ? '漫画' : '书目'}
                    </Text>
                    <Pressable
                      onPress={() => setFilterState(DEFAULT_STORE_FILTER_STATE)}
                      accessibilityRole="button"
                      accessibilityLabel="重置全部筛选条件"
                      style={({ pressed }) => [
                        styles.filterResetBtn,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text style={styles.filterResetBtnText}>重置筛选</Text>
                    </Pressable>
                  </PaperCard>
                ) : libraryViewMode === 'grid' ? (
                  renderBookGrid(visibleLibraryRows, 'library')
                ) : (
                  renderBookList(visibleLibraryBooks, 'library-list')
                )}

                {renderedLibraryCount < filteredLibraryBooks.length ? (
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
                    accessibilityLabel={`展开更多${isComicChannel ? '漫画' : '书目'}`}
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={styles.loadMoreText}>
                      展开更多（已显示{' '}
                      {Math.min(renderedLibraryCount, filteredLibraryBooks.length)}{' '}
                      / {filteredLibraryBooks.length}{' '}
                      {isComicChannel ? '部' : '本'}，下滑自动加载）
                    </Text>
                  </Pressable>
                ) : null}

                {activeCatalog.nextPageUrl ? (
                  <Pressable
                    onPress={() => void handleLoadMoreRemoteBooks()}
                    disabled={bookSourceLoadingMore}
                    accessibilityRole="button"
                    accessibilityLabel={`继续加载下一页${isComicChannel ? '漫画' : '书目'}`}
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      styles.loadMoreRemoteBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    {bookSourceLoadingMore ? (
                      <View style={styles.loadMoreRemoteInner}>
                        <ActivityIndicator size="small" color={INK_GREEN} />
                        <Text style={styles.loadMoreRemoteText}>
                          正在自动加载下一页{isComicChannel ? '漫画' : '书目'}…
                        </Text>
                      </View>
                    ) : (
                      <Text style={styles.loadMoreRemoteText}>
                        继续加载下一页（已载入 {activeCatalog.books.length}{' '}
                        {isComicChannel ? '部' : '本'}，下滑自动续载）
                      </Text>
                    )}
                  </Pressable>
                ) : null}
              </View>
            </View>
          ) : (
            /* 分类视图：筛选排序条 + 网格/列表 + （仅图书）从一个场景开始 */
            <View style={styles.mainStack}>
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionTitleCopy}>
                    <Text {...DAWN_SERIF_WEB_ATTR} style={styles.sectionTitle}>
                      {activeCategory?.label ??
                        (isComicChannel ? '分类漫画' : '分类书目')}
                    </Text>
                    <Text style={styles.sectionSub} numberOfLines={1}>
                      共 {activeCategoryBooks.length}{' '}
                      {isComicChannel
                        ? '部 · 点击海报查看话数与在线追漫'
                        : '本 · 点击看场景并开聊'}
                    </Text>
                  </View>
                </View>

                <StoreFilterSortBar
                  variant={isComicChannel ? 'comic' : 'book'}
                  filter={filterState}
                  onChangeFilter={setFilterState}
                  viewMode={libraryViewMode}
                  onChangeViewMode={setLibraryViewMode}
                  filteredCount={activeCategoryBooks.length}
                  availableFormats={availableFormatsInCatalog}
                  availableComicHints={
                    isComicChannel ? availableComicHintsInCatalog : undefined
                  }
                />

                {activeCategoryBooks.length === 0 ? (
                  <PaperCard style={styles.filterEmptyCard}>
                    <Text style={styles.filterEmptyTitle}>
                      当前筛选条件下暂无{isComicChannel ? '漫画' : '书目'}
                    </Text>
                    <Pressable
                      onPress={() => setFilterState(DEFAULT_STORE_FILTER_STATE)}
                      accessibilityRole="button"
                      accessibilityLabel="重置筛选条件"
                      style={({ pressed }) => [
                        styles.filterResetBtn,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text style={styles.filterResetBtnText}>重置筛选</Text>
                    </Pressable>
                  </PaperCard>
                ) : libraryViewMode === 'grid' ? (
                  renderBookGrid(visibleCategoryRows, `cat-${activeTabId}`)
                ) : (
                  renderBookList(visibleCategoryBooks, `cat-list-${activeTabId}`)
                )}

                {renderedLibraryCount < activeCategoryBooks.length ? (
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
                    accessibilityLabel={`展开更多分类${isComicChannel ? '漫画' : '书目'}`}
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={styles.loadMoreText}>
                      展开更多（已显示{' '}
                      {Math.min(renderedLibraryCount, activeCategoryBooks.length)}{' '}
                      / {activeCategoryBooks.length}{' '}
                      {isComicChannel ? '部' : '本'}，下滑自动加载）
                    </Text>
                  </Pressable>
                ) : null}

                {activeCatalog.nextPageUrl ? (
                  <Pressable
                    onPress={() => void handleLoadMoreRemoteBooks()}
                    disabled={bookSourceLoadingMore}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      styles.loadMoreRemoteBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    {bookSourceLoadingMore ? (
                      <View style={styles.loadMoreRemoteInner}>
                        <ActivityIndicator size="small" color={INK_GREEN} />
                        <Text style={styles.loadMoreRemoteText}>
                          正在拉取下一页{isComicChannel ? '漫画' : '书目'}…
                        </Text>
                      </View>
                    ) : (
                      <Text style={styles.loadMoreRemoteText}>
                        加载下一页更多{isComicChannel ? '漫画' : '书目'}（已载入{' '}
                        {activeCatalog.books.length} {isComicChannel ? '部' : '本'}）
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
                        style={styles.sectionTitle}
                      >
                        从一个场景开始
                      </Text>
                      <Text style={styles.sectionSub} numberOfLines={1}>
                        点一个具体问题，直接带入对应书目开口练
                      </Text>
                    </View>
                    {categoryScenariosPool.length > 4 ? (
                      <Pressable
                        onPress={() =>
                          setScenarioBatchIndex((prev) => prev + 1)
                        }
                        accessibilityRole="button"
                        accessibilityLabel="换一组练习场景"
                        style={({ pressed }) => [
                          styles.shuffleBtn,
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <RefreshIcon size={11.5} color={INK_GREEN} />
                        <Text style={styles.shuffleBtnText}>换一组</Text>
                      </Pressable>
                    ) : null}
                  </View>

                  <View style={styles.scenarioStack}>
                    {visibleCategoryScenarios.map((sc) => {
                      const isBusy = startingScenarioId === sc.id;
                      return (
                        <Pressable
                          key={sc.id}
                          onPress={() => void handleStartCategoryScenario(sc)}
                          accessibilityRole="button"
                          accessibilityLabel={`开始情景对话：${sc.tag}，${sc.promptLine1}`}
                          style={({ pressed }) => [
                            styles.scenarioCard,
                            pressed && styles.tactilePressed,
                          ]}
                        >
                          <View style={styles.scenarioCardBody}>
                            <Text
                              style={styles.scenarioTagLine}
                              numberOfLines={1}
                            >
                              {sc.tag} · 面对{sc.role}
                            </Text>
                            <Text
                              {...DAWN_SERIF_WEB_ATTR}
                              style={styles.scenarioPrompt}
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
                                color={INK_GREEN}
                              />
                            ) : (
                              <View style={styles.scenarioGoPill}>
                                <MicIcon size={10} color={INK_GREEN} />
                                <Text style={styles.scenarioGoText}>去聊</Text>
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
          isVideoChannel
            ? '搜索影视'
            : isComicChannel
              ? '搜索漫画'
              : '搜索书城'
        }
        subtitle={
          isVideoChannel
            ? searchScope === 'all'
              ? `跨 ${videoChannelSources.length} 个已启用片源实时聚合检索`
              : activeVideoData
                ? `当前片源已载入 ${activeVideoData.items.length} 部，支持在线全库搜片`
                : '检索影视片单'
            : searchScope === 'all'
              ? `跨 ${activeChannelSources.length} 个已启用${isComicChannel ? '漫源' : '书源'}实时聚合检索`
              : activeCatalog
                ? `当前源已载入 ${activeCatalog.books.length} ${isComicChannel ? '部漫画' : '本书'}`
                : `检索${isComicChannel ? '漫画' : '书城'}目录`
        }
      >
        <View style={styles.searchSheetBody}>
          {/* 搜索范围切换：当前源 ｜ 全源聚合 */}
          <View style={styles.searchScopeTrack} accessibilityRole="tablist">
            <Pressable
              onPress={() => setSearchScope('current')}
              accessibilityRole="tab"
              accessibilityState={{ selected: searchScope === 'current' }}
              style={({ pressed }) => [
                styles.searchScopeBtn,
                searchScope === 'current' &&
                  (isComicChannel || isVideoChannel
                    ? styles.searchScopeBtnActiveComic
                    : styles.searchScopeBtnActiveBook),
                pressed && styles.tactilePressed,
              ]}
            >
              <Text
                style={[
                  styles.searchScopeText,
                  searchScope === 'current' && styles.searchScopeTextActive,
                ]}
              >
                当前源
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setSearchScope('all')}
              accessibilityRole="tab"
              accessibilityState={{ selected: searchScope === 'all' }}
              style={({ pressed }) => [
                styles.searchScopeBtn,
                searchScope === 'all' &&
                  (isComicChannel || isVideoChannel
                    ? styles.searchScopeBtnActiveComic
                    : styles.searchScopeBtnActiveBook),
                pressed && styles.tactilePressed,
              ]}
            >
              <Text
                style={[
                  styles.searchScopeText,
                  searchScope === 'all' && styles.searchScopeTextActive,
                ]}
              >
                全源聚合 (
                {isVideoChannel
                  ? videoChannelSources.length
                  : activeChannelSources.length}
                )
              </Text>
            </Pressable>
          </View>

          <View style={styles.searchInputWrap}>
            <SearchIcon size={14} color={DAWN_SUBTLE} />
            <TextInput
              value={searchQuery}
              onChangeText={(text) => {
                setSearchQuery(text);
                if (!text.trim()) {
                  setRemoteSearchBooks(null);
                  setRemoteSearchQueryTag('');
                  setCrossSourceRemoteMap({});
                  setCrossSourceRemoteTag('');
                  setVideoRemoteSearchMap({});
                  setVideoRemoteSearchTag('');
                }
              }}
              onSubmitEditing={() => {
                if (
                  isVideoChannel
                    ? videoChannelSources.length > 0
                    : searchScope === 'all'
                      ? crossSourceRemoteCapableCount > 0
                      : Boolean(activeCatalog?.searchUrlTemplate)
                ) {
                  void handleRemoteSearchSubmit();
                }
              }}
              placeholder={
                isVideoChannel
                  ? searchScope === 'all'
                    ? '搜片名 / 演员 / 频道（全源并发搜片）…'
                    : '搜片名 / 演员 / 频道…'
                  : isComicChannel
                    ? searchScope === 'all'
                      ? '搜漫画名 / 作者（全源聚合检索）…'
                      : '搜漫画名 / 作者…'
                    : searchScope === 'all'
                      ? '搜书名 / 作者（全源聚合检索）…'
                      : activeCatalog?.searchUrlTemplate
                        ? '搜书名 / 作者（支持全库在线检索）…'
                        : '搜书名 / 作者 / 编号 / 场景…'
              }
              placeholderTextColor="#8A928E"
              autoFocus={Platform.OS === 'web'}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                onPress={() => {
                  setSearchQuery('');
                  setRemoteSearchBooks(null);
                  setRemoteSearchQueryTag('');
                  setCrossSourceRemoteMap({});
                  setCrossSourceRemoteTag('');
                  setVideoRemoteSearchMap({});
                  setVideoRemoteSearchTag('');
                }}
                accessibilityRole="button"
                accessibilityLabel="清空搜索词"
                style={styles.searchClearBtn}
              >
                <Text style={styles.searchClearText}>清空</Text>
              </Pressable>
            ) : null}
          </View>

          {searchQuery.trim().length > 0 &&
          (isVideoChannel
            ? videoChannelSources.length > 0
            : searchScope === 'all'
              ? crossSourceRemoteCapableCount > 0
              : Boolean(activeCatalog?.searchUrlTemplate)) ? (
            <Pressable
              onPress={() => void handleRemoteSearchSubmit()}
              disabled={remoteSearching}
              accessibilityRole="button"
              accessibilityLabel={`在线检索：${searchQuery.trim()}`}
              style={({ pressed }) => [
                styles.remoteSearchBar,
                pressed && styles.tactilePressed,
              ]}
            >
              {remoteSearching ? (
                <ActivityIndicator size="small" color={INK_GREEN} />
              ) : (
                <SearchIcon size={13} color={INK_GREEN} />
              )}
              <Text style={styles.remoteSearchBarText} numberOfLines={1}>
                {remoteSearching
                  ? searchScope === 'all'
                    ? isVideoChannel
                      ? `正在并发向 ${Math.min(5, videoChannelSources.length)} 个片源在线搜片…`
                      : `正在并发向 ${crossSourceRemoteCapableCount} 个源在线检索…`
                    : `正在向「${(isVideoChannel ? resolvedActiveVideoSource?.name : resolvedActiveSource?.name) ?? '当前源'}」在线检索…`
                  : searchScope === 'all'
                    ? isVideoChannel
                      ? `全源并发在线搜片：“${searchQuery.trim()}”`
                      : `并发在线检索 ${crossSourceRemoteCapableCount} 个支持搜索的源：“${searchQuery.trim()}”`
                    : isVideoChannel
                      ? `在线检索当前片源全库：“${searchQuery.trim()}”`
                      : `在线检索当前源全库：“${searchQuery.trim()}”`}
              </Text>
            </Pressable>
          ) : null}

          <View style={styles.quickTagsWrap}>
            {(isVideoChannel
              ? VIDEO_SEARCH_QUICK_TAGS
              : isComicChannel
                ? COMIC_SEARCH_QUICK_TAGS
                : SEARCH_QUICK_TAGS
            ).map((tag) => (
              <Pressable
                key={tag}
                onPress={() => setSearchQuery(tag)}
                style={({ pressed }) => [
                  styles.quickTagChip,
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text style={styles.quickTagText}>{tag}</Text>
              </Pressable>
            ))}
          </View>

          {isVideoChannel ? (
            searchScope === 'all' ? (
              <>
                {searchQuery.trim().length > 0 ? (
                  <Text style={styles.searchCountHint}>
                    跨 {videoCrossSourceSearchGroups.length} 个片源共找到{' '}
                    {videoCrossSourceTotalHits} 部影片
                  </Text>
                ) : (
                  <Text style={styles.searchCountHint}>
                    已加载片源快捷预览（输入片名后点击上方按钮可全源并发搜片）
                  </Text>
                )}

                {videoCrossSourceSearchGroups.length === 0 ? (
                  <View style={styles.searchEmptyBox}>
                    <Text style={styles.searchEmptyText}>
                      {searchQuery.trim().length > 0
                        ? `暂未在本地缓存命中「${searchQuery.trim()}」，点击上方「全源并发在线搜片」实时检索。`
                        : '暂未加载片源缓存，请先选择一个影视片源。'}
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
                              styles.crossSourceBadgeComic,
                            ]}
                          >
                            <Text
                              style={[
                                styles.crossSourceBadgeText,
                                styles.crossSourceBadgeTextComic,
                              ]}
                              numberOfLines={1}
                            >
                              {group.sourceName}
                            </Text>
                          </View>
                          <Text style={styles.crossSourceGroupCount}>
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
                  <Text style={styles.searchCountHint}>
                    找到 {videoCurrentSearchResults.length} 部匹配影片
                  </Text>
                ) : null}
                {videoCurrentSearchResults.length === 0 ? (
                  <View style={styles.searchEmptyBox}>
                    <Text style={styles.searchEmptyText}>
                      当前片单缓存未找到「{searchQuery.trim()}」，可点击上方在线检索全库或切换「全源聚合」。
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
                <Text style={styles.searchCountHint}>
                  跨 {crossSourceSearchGroups.length} 个源共找到{' '}
                  {crossSourceTotalHits} {isComicChannel ? '部漫画' : '本匹配书目'}
                </Text>
              ) : (
                <Text style={styles.searchCountHint}>
                  已缓存目录快捷预览（输入关键词即时跨源检索）
                </Text>
              )}

              {crossSourceSearchGroups.length === 0 ? (
                <View style={styles.searchEmptyBox}>
                  <Text style={styles.searchEmptyText}>
                    {searchQuery.trim().length > 0
                      ? `全源暂未找到与「${searchQuery.trim()}」相关的结果，可尝试点击上方并发在线检索。`
                      : `当前频道暂未加载目录缓存，请先选择一个${isComicChannel ? '漫源' : '书源'}或点击「发现源」。`}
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
                              groupIsComic && styles.crossSourceBadgeComic,
                            ]}
                          >
                            <Text
                              style={[
                                styles.crossSourceBadgeText,
                                groupIsComic && styles.crossSourceBadgeTextComic,
                              ]}
                              numberOfLines={1}
                            >
                              {group.sourceName}
                            </Text>
                          </View>
                          <Text style={styles.crossSourceGroupCount}>
                            {group.items.length} 条
                          </Text>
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
                                onPress={() => {
                                  setSearchOpen(false);
                                  openBookDetail(book, group.sourceId);
                                }}
                                accessibilityRole="button"
                                accessibilityLabel={`查看《${book.title}》，来自 ${group.sourceName}`}
                                style={({ pressed }) => [
                                  styles.searchResultRow,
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
                                      style={styles.searchResultTitle}
                                      numberOfLines={1}
                                    >
                                      {itemIsComic ? '' : '《'}
                                      {renderHighlightedText(
                                        book.title,
                                        searchQuery,
                                        styles.searchHighlight
                                      )}
                                      {itemIsComic ? '' : '》'}
                                    </Text>
                                  </View>
                                  <Text
                                    style={styles.searchResultMeta}
                                    numberOfLines={1}
                                  >
                                    {book.author ? (
                                      <>
                                        {renderHighlightedText(
                                          book.author,
                                          searchQuery,
                                          styles.searchHighlight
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
                                <ChevronIcon size={13} color="#8A928E" />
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
                <Text style={styles.searchCountHint}>
                  找到 {searchResults.length}{' '}
                  {isComicChannel ? '部匹配漫画' : '本匹配书目'}
                </Text>
              ) : null}

              {searchResults.length === 0 ? (
                <View style={styles.searchEmptyBox}>
                  <Text style={styles.searchEmptyText}>
                    没有找到与「{searchQuery.trim()}」相关的
                    {isComicChannel ? '漫画' : '书'}，试试其他关键词或切换「全源聚合」。
                  </Text>
                </View>
              ) : (
                <View style={styles.searchResultList}>
                  {searchResults.map((book) => {
                    const coverUri = resolveCoverUri(book);
                    const coverColor = resolveDimensionCoverColor(
                      book.dimension,
                      book.coverColor
                    );
                    const coverAccent = resolveCoverAccentForColor(coverColor);
                    const catLabel =
                      categoryLabelMap.get(book.categoryId) ??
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
                      ? toComicBadgeMetaLike(book, activeCatalog)
                      : null;
                    const topScenario = !itemIsComic
                      ? (primaryScenarioByBookId.get(book.id) ?? null)
                      : null;

                    return (
                      <Pressable
                        key={book.id}
                        onPress={() => {
                          setSearchOpen(false);
                          openBookDetail(book);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`查看《${book.title}》`}
                        style={({ pressed }) => [
                          styles.searchResultRow,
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
                              style={styles.searchResultTitle}
                              numberOfLines={1}
                            >
                              {itemIsComic ? '' : '《'}
                              {renderHighlightedText(
                                book.title,
                                searchQuery,
                                styles.searchHighlight
                              )}
                              {itemIsComic ? '' : '》'}
                            </Text>
                          </View>
                          <Text style={styles.searchResultMeta} numberOfLines={1}>
                            {book.author ? (
                              <>
                                {renderHighlightedText(
                                  book.author,
                                  searchQuery,
                                  styles.searchHighlight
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
                        <ChevronIcon size={13} color="#8A928E" />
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
            <View style={styles.detailHeroCard}>
              {Platform.OS === 'web' ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      backgroundImage: `radial-gradient(ellipse 90% 100% at 18% 12%, ${hexToRgba(selectedBookCoverColor, 0.14)}, transparent 72%)`,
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
                      disabled={retryingPrivateCover}
                      accessibilityRole="button"
                      accessibilityLabel="重试加载私有源封面"
                      style={({ pressed }) => [
                        styles.retryCoverBtn,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      {retryingPrivateCover ? (
                        <ActivityIndicator size="small" color={INK_GREEN} />
                      ) : (
                        <RefreshIcon size={11} color={INK_GREEN} />
                      )}
                      <Text style={styles.retryCoverBtnText} numberOfLines={1}>
                        {retryingPrivateCover ? '加载中…' : '重试封面'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                <View style={styles.detailHeroInfo}>
                  <Text
                    {...(isSelectedComic ? {} : DAWN_SERIF_WEB_ATTR)}
                    style={styles.detailBookTitle}
                    numberOfLines={2}
                  >
                    {isSelectedComic
                      ? selectedBook.title
                      : `《${selectedBook.title}》`}
                  </Text>
                  <Text style={styles.detailBookAuthor} numberOfLines={1}>
                    {selectedBook.author ? `${selectedBook.author} · ` : ''}
                    {categoryLabelMap.get(selectedBook.categoryId) ??
                      DIMENSION_META[selectedBook.dimension].label}
                    {selectedBook.year ? ` · ${selectedBook.year}` : ''}
                  </Text>

                  <View style={styles.detailBadgeRow}>
                    {isSelectedComic && selectedComicMeta ? (
                      <>
                        <View style={styles.detailComicModeChip}>
                          <Text style={styles.detailComicModeChipText}>
                            {selectedComicMeta.modeLabel}
                          </Text>
                        </View>
                        {selectedComicMeta.languageLabel ? (
                          <View style={styles.detailMetaChip}>
                            <Text style={styles.detailMetaChipText}>
                              {selectedComicMeta.languageLabel}
                            </Text>
                          </View>
                        ) : null}
                        <View style={styles.detailMetaChip}>
                          <Text style={styles.detailMetaChipText}>
                            {comicPreviewTotalCount > 0
                              ? `共 ${comicPreviewTotalCount} 话`
                              : selectedComicMeta.statusLabel}
                          </Text>
                        </View>
                      </>
                    ) : selectedBook.sizeBytes > 0 ||
                      (typeof selectedBook.chapterCount === 'number' &&
                        selectedBook.chapterCount > 0) ? (
                      <View style={styles.detailMetaChip}>
                        <Text style={styles.detailMetaChipText}>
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
                        (selectedBookImportedId || isSelectedOnlineComicFollowed)
                          ? styles.detailStatusChipShelved
                          : styles.detailStatusChipCloud,
                      ]}
                    >
                      <Text
                        style={[
                          styles.detailStatusChipText,
                          (selectedBookImportedId || isSelectedOnlineComicFollowed)
                            ? styles.detailStatusChipTextShelved
                            : styles.detailStatusChipTextCloud,
                        ]}
                      >
                        {isSelectedOnlineComic
                          ? isSelectedOnlineComicFollowed
                            ? '已追漫'
                            : '在线秒看'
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
                      <View style={styles.detailSourceChip}>
                        <Text
                          style={styles.detailSourceChipText}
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

                  {!isSelectedComic && !selectedBookImportedId ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="加入书架"
                      disabled={
                        addingToShelf ||
                        startingDialogue ||
                        usingPersonalNote ||
                        upgradingStructure
                      }
                      onPress={() => void handleAddSelectedBookToShelf()}
                      style={({ pressed }) => [
                        styles.addToShelf,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Text style={styles.addLabel}>
                        {addingToShelf ? '正在下载…' : '＋ 加入书架'}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>

              {selectedBook.description ? (
                <View style={styles.detailDescBlock}>
                  <View style={styles.detailDescHeaderRow}>
                    <Text style={styles.detailDescLabel}>内容简介</Text>
                    {selectedBook.description.length > 90 ? (
                      <Pressable
                        onPress={() =>
                          setDetailDescExpanded((prev) => !prev)
                        }
                        accessibilityRole="button"
                        accessibilityState={{ expanded: detailDescExpanded }}
                        hitSlop={6}
                      >
                        <Text style={styles.detailDescToggle}>
                          {detailDescExpanded ? '收起' : '展开全文'}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                  <Text
                    style={styles.detailDesc}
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
              <View style={styles.personalConflictCard}>
                <View style={styles.personalConflictCopy}>
                  <Text style={styles.personalConflictTitle}>
                    书架已有同名自建笔记《
                    {selectedBookPersonalNoteItem?.title || selectedBook.title}》
                  </Text>
                  <Text style={styles.personalConflictDesc}>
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
                    <Text style={styles.personalConflictLinkText}>
                      去阅读笔记 ›
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {/* 推荐实战场景 / 默认先练章节卡（仅图书显示） */}
            {!isSelectedComic && selectedBookFirstPractice ? (
              <View style={styles.detailFirstPracticeCard}>
                <View style={styles.detailFirstPracticeHeader}>
                  <SparkIcon size={11} color={INK_GREEN} />
                  <Text style={styles.detailFirstPracticeEyebrow}>
                    {selectedBookFirstPractice.eyebrow}
                    {selectedBookScenarios[0]
                      ? ` · ${selectedBookScenarios[0].tag}`
                      : ''}
                  </Text>
                </View>
                <Text
                  {...DAWN_SERIF_WEB_ATTR}
                  style={styles.detailFirstPracticeHeading}
                  numberOfLines={2}
                >
                  {selectedBookScenarios[0]
                    ? `“${selectedBookScenarios[0].promptLine1}${selectedBookScenarios[0].promptLine2}”`
                    : selectedBookFirstPractice.heading}
                </Text>
                <Text
                  style={styles.detailFirstPracticeMethod}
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
              />
            ) : null}

            {/* 主操作按钮行：在线漫画 = 零下载秒开「开始阅读 / 继续阅读」+ 0ms「＋ 追漫 / 已追漫」；本地 CBZ = 入架阅读；图书 = 「用这本对话」+「去阅读 / 开始阅读」 */}
            {isSelectedOnlineComic ? (
              <View style={styles.detailActionsRow}>
                <Pressable
                  onPress={() =>
                    openOnlineComicReader(
                      selectedBook,
                      selectedBookEffectiveSourceId
                    )
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedOnlineComicRecord
                      ? `继续在线阅读《${selectedBook.title}》`
                      : `开始在线阅读《${selectedBook.title}》`
                  }
                  style={({ pressed }) => [
                    styles.detailPrimaryPillBtn,
                    styles.detailPrimaryPillBtnComic,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <BookIcon size={15} color="#FFFFFF" />
                  <Text style={styles.detailPrimaryPillText} numberOfLines={1}>
                    {selectedOnlineComicRecord &&
                    (selectedOnlineComicRecord.chapterId ||
                      selectedOnlineComicRecord.pageIndex > 0)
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
                    isSelectedOnlineComicFollowed &&
                      styles.detailSecondaryPillBtnShelved,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  {isSelectedOnlineComicFollowed ? (
                    <CheckIcon size={13} color={INK_GREEN} strokeWidth={2.6} />
                  ) : (
                    <PlusIcon size={14} color={DAWN_INK} strokeWidth={2.2} />
                  )}
                  <Text
                    style={[
                      styles.detailSecondaryPillText,
                      isSelectedOnlineComicFollowed &&
                        styles.detailSecondaryPillTextShelved,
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
                    upgradingStructure ||
                    openingChapterIndex !== null
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedBookImportedId
                      ? `继续阅读《${selectedBook.title}》`
                      : `开始阅读《${selectedBook.title}》`
                  }
                  style={({ pressed }) => [
                    styles.detailPrimaryPillBtn,
                    styles.detailPrimaryPillBtnComic,
                    pressed && styles.tactilePressed,
                    (openingChapterIndex !== null) && { opacity: 0.65 },
                  ]}
                >
                  {addingToShelf || openingChapterIndex !== null ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <BookIcon size={15} color="#FFFFFF" />
                  )}
                  <Text style={styles.detailPrimaryPillText} numberOfLines={1}>
                    {openingChapterIndex !== null
                      ? '正在打开章节…'
                      : addingToShelf
                        ? '加载目录…'
                        : selectedBookImportedId
                          ? '去阅读'
                          : '开始阅读'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void handleAddSelectedBookToShelf(false)}
                  disabled={
                    addingToShelf ||
                    startingDialogue ||
                    usingPersonalNote ||
                    upgradingStructure ||
                    openingChapterIndex !== null
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    selectedBookImportedId ? '已在追漫架，点击阅读' : '加入追漫架'
                  }
                  style={({ pressed }) => [
                    styles.detailSecondaryPillBtn,
                    selectedBookImportedId &&
                      styles.detailSecondaryPillBtnShelved,
                    pressed && styles.tactilePressed,
                    (openingChapterIndex !== null) && { opacity: 0.55 },
                  ]}
                >
                  {selectedBookImportedId ? (
                    <Animated.View
                      style={{ transform: [{ scale: shelfAddedCheckScale }] }}
                    >
                      <CheckIcon size={13} color={INK_GREEN} strokeWidth={2.6} />
                    </Animated.View>
                  ) : (
                    <PlusIcon size={14} color={DAWN_INK} strokeWidth={2.2} />
                  )}
                  <Text
                    style={[
                      styles.detailSecondaryPillText,
                      selectedBookImportedId &&
                        styles.detailSecondaryPillTextShelved,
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
                  style={({ pressed }) => [
                    styles.detailPrimaryPillBtn,
                    pressed && styles.tactilePressed,
                    (addingToShelf || usingPersonalNote || upgradingStructure) && {
                      opacity: 0.55,
                    },
                  ]}
                >
                  {startingDialogue ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <MicIcon size={14} color="#FFFFFF" />
                  )}
                  <Text style={styles.detailPrimaryPillText} numberOfLines={1}>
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
                  style={({ pressed }) => [
                    styles.detailSecondaryPillBtn,
                    selectedBookImportedId &&
                      styles.detailSecondaryPillBtnShelved,
                    pressed && styles.tactilePressed,
                    (startingDialogue || usingPersonalNote || upgradingStructure) && {
                      opacity: 0.55,
                    },
                  ]}
                >
                  {addingToShelf ? (
                    <ActivityIndicator size="small" color={INK_GREEN} />
                  ) : detailReadyBookId ? (
                    <Animated.View
                      style={{ transform: [{ scale: shelfAddedCheckScale }] }}
                    >
                      <CheckIcon size={13} color={INK_GREEN} strokeWidth={2.6} />
                    </Animated.View>
                  ) : (
                    <BookIcon size={16} color={INK_GREEN} />
                  )}
                  <Text
                    style={[
                      styles.detailSecondaryPillText,
                      selectedBookImportedId &&
                        styles.detailSecondaryPillTextShelved,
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
              <View style={styles.detailErrorBox} accessibilityRole="alert">
                <Text style={styles.detailErrorText}>{detailError}</Text>
              </View>
            ) : null}

            {/* 漫画在线章节目录预览列表（点击任意话直接入架并跳转到该话） */}
            {isSelectedComic ? (
              <ComicChapterPreviewList
                chapters={comicPreviewChapters}
                totalCount={
                  comicPreviewTotalCount || selectedBook.chapterCount
                }
                loading={comicPreviewLoading}
                error={comicPreviewError}
                note={comicPreviewNote}
                activeChapterIndex={openingChapterIndex}
                onSelectChapter={(chapter, idx) =>
                  void handleSelectComicChapter(chapter, idx)
                }
                onRetry={() => setComicPreviewRetryKey((prev) => prev + 1)}
              />
            ) : null}

            {/* 旧版 v5.0 目录结构升级提示（仅已入架图书检查） */}
            {!isSelectedComic && selectedBookUpgradeHint?.needsUpgrade ? (
              <View style={styles.structureUpgradeCard}>
                <Text style={styles.structureUpgradeText}>
                  检测到旧版目录结构（当前 {selectedBookUpgradeHint.existingSections}{' '}
                  节
                  {selectedBookUpgradeHint.catalogChapters > 0
                    ? ` / 原书目录 ${selectedBookUpgradeHint.catalogChapters} 章`
                    : ''}
                  ）。更新目录结构时将优先按章节精确匹配，无法定位的旧书签/已读会回迁合并到正文首节，并保留原有批注与隐私设置。
                </Text>
                <Pressable
                  onPress={() => void handleUpgradeSelectedBookStructure()}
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
                    pressed && styles.tactilePressed,
                    upgradingStructure && styles.structureUpgradeBtnBusy,
                  ]}
                >
                  {upgradingStructure ? (
                    <ActivityIndicator size="small" color={INK_GREEN} />
                  ) : (
                    <RefreshIcon size={13} color={INK_GREEN} />
                  )}
                  <Text style={styles.structureUpgradeBtnText}>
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
                    ? styles.upgradeFeedbackOk
                    : styles.upgradeFeedbackError,
                ]}
                accessibilityRole="alert"
              >
                <Text
                  style={[
                    styles.upgradeFeedbackText,
                    upgradeFeedback.ok
                      ? styles.upgradeFeedbackTextOk
                      : styles.upgradeFeedbackTextError,
                  ]}
                >
                  {upgradeFeedback.message}
                </Text>
              </View>
            ) : null}

            {/* 中部：「可以这样练」具体情景（仅图书显示） */}
            {!isSelectedComic && selectedBookScenarios.length > 0 ? (
              <View style={styles.detailPracticeBlock}>
                <Text {...DAWN_SERIF_WEB_ATTR} style={styles.detailSectionTitle}>
                  可以这样练
                </Text>
                <View style={styles.detailScenarioList}>
                  {selectedBookScenarios.map((sc) => (
                    <Pressable
                      key={sc.id}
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
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <View style={styles.detailScenarioCopy}>
                        <Text
                          style={styles.detailScenarioTag}
                          numberOfLines={1}
                        >
                          {sc.tag} · 面对{sc.role}
                        </Text>
                        <Text
                          {...DAWN_SERIF_WEB_ATTR}
                          style={styles.detailScenarioPrompt}
                          numberOfLines={2}
                        >
                          “{sc.promptLine1}
                          {sc.promptLine2}”
                        </Text>
                      </View>
                      <ChevronIcon size={14} color={INK_GREEN} />
                    </Pressable>
                  ))}
                </View>
              </View>
            ) : null}

            {/* 底部极低调折叠区：技术信息（编号、年份、章节数、格式大小、SHA-256） */}
            <View style={styles.techCollapseWrap}>
              <Pressable
                onPress={() => setDetailTechExpanded((prev) => !prev)}
                accessibilityRole="button"
                accessibilityState={{ expanded: detailTechExpanded }}
                style={styles.techCollapseHead}
              >
                <Text style={styles.techCollapseLabel}>
                  {isSelectedComic ? '漫画信息与来源' : '图书信息与校验'}
                </Text>
                <Text style={styles.techCollapseToggle}>
                  {detailTechExpanded ? '收起' : '展开'}
                </Text>
              </Pressable>

              {detailTechExpanded ? (
                <View style={styles.techMetaGrid}>
                  {selectedBookSource ? (
                    <Text style={styles.techMetaLine}>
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
                                : '（晴语目录协议）'}
                    </Text>
                  ) : null}
                  <Text style={styles.techMetaLine}>
                    作品编号：{selectedBook.code || selectedBook.id}
                  </Text>
                  {selectedBook.year ? (
                    <Text style={styles.techMetaLine}>
                      出版年份：{selectedBook.year}
                    </Text>
                  ) : null}
                  {typeof selectedBook.chapterCount === 'number' &&
                  selectedBook.chapterCount > 0 ? (
                    <Text style={styles.techMetaLine}>
                      章节结构：约 {selectedBook.chapterCount}{' '}
                      {isSelectedComic ? '话' : '章'}
                    </Text>
                  ) : null}
                  <Text style={styles.techMetaLine}>
                    文件格式：{selectedBook.format.toUpperCase()}
                    {selectedBook.sizeBytes > 0
                      ? ` · ${formatFileSize(selectedBook.sizeBytes)}`
                      : isSelectedComic
                        ? ' · 在线流式加载'
                        : ' · 下载时获取大小'}
                  </Text>
                  {!isSelectedComic ? (
                    <Text style={styles.techMetaLine}>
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

      {/* 影片全屏极简影院播放 Modal */}
      <VideoDetailSheet
        visible={selectedVideo !== null}
        video={selectedVideo}
        sourceName={
          videoChannelSources.find(
            (s) => s.id === (selectedVideoSourceIdModal ?? activeVideoSourceId)
          )?.name ?? resolvedActiveVideoSource?.name
        }
        sourceId={selectedVideoSourceIdModal ?? activeVideoSourceId ?? ''}
        enforceHd={videoChannelSources.some(
          (source) => source.id === (selectedVideoSourceIdModal ?? activeVideoSourceId) && Boolean(source.videoQuality)
        )}
        watchRecord={
          selectedVideo && (selectedVideoSourceIdModal ?? activeVideoSourceId)
            ? (videoWatchByCompositeKey.get(
                `${selectedVideoSourceIdModal ?? activeVideoSourceId}::${selectedVideo.id}`
              ) ?? null)
            : null
        }
        onClose={() => {
          setSelectedVideo(null);
          setSelectedVideoSourceIdModal(null);
        }}
        onSaveWatchProgress={handleSaveVideoWatchProgress}
        onUpdateSeriesPrefs={handleUpdateVideoSeriesPrefs}
      />

      {/* 书城内「发现书源 / 发现漫源 / 发现片源」精选市场 Sheet */}
      <SourceMarketSheet
        visible={sourceMarketOpen}
        onClose={() => setSourceMarketOpen(false)}
        channel={activeChannel}
        existingSources={bookSources}
        activeSourceId={isVideoChannel ? activeVideoSourceId : activeSourceId}
        onSelectSource={(sid) => {
          handleSelectChannelSource(sid);
          setSourceMarketOpen(false);
        }}
        onAddPreset={(preset) => handleAddCuratedPreset(preset)}
        onOpenSourceManager={() =>
          router.push(
            (isVideoChannel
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
    paddingBottom: 92,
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
    gap: 10,
    paddingHorizontal: 2,
    marginTop: 0,
    marginBottom: 8,
  },
  topBarWide: {
    marginTop: 6,
    marginBottom: 14,
  },
  topBarTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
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
    paddingVertical: 2.5,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT,
  },
  bookCountPillText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  topBarRightActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topBackFeaturedBtn: {
    minHeight: 34,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.86)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    ...SILK_PILL_SHADOW_WEB,
  },
  topBackFeaturedText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  videoLibraryShortcut: {
    alignSelf: 'flex-start',
    minHeight: 44,
    marginBottom: 8,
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
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.86)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
    ...SILK_PILL_SHADOW_WEB,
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
    fontSize: 10.5,
    fontWeight: '600',
    color: INK_GREEN,
    flexShrink: 1,
  },
  resumeBookTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 12.5,
    fontWeight: '700',
    color: DAWN_INK,
  },
  resumePrimaryBtn: {
    height: 28,
    paddingHorizontal: 11,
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
    fontSize: 11,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // 2. 分类胶囊条
  categoryScroll: {
    marginBottom: 16,
    flexGrow: 0,
  },
  categoryScrollContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    paddingRight: 8,
  },
  categoryPill: {
    paddingHorizontal: 15,
    minHeight: 37,
    justifyContent:'center',
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255,255,255,0.84)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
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
    gap: 3.5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  scenarioGoText: {
    fontSize: 11,
    fontWeight: '600',
    color: INK_GREEN,
  },

  // 搜索 Sheet（2A1 胶囊输入框 + 热搜快选 + 关键词高亮）
  searchSheetBody: {
    gap: 10,
    paddingBottom: 10,
  },
  searchInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: PAPER_SURFACE_SOLID,
    borderWidth: 1,
    borderColor: 'rgba(25,74,59,0.12)',
    borderRadius: radius.pill,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 13,
    color: DAWN_INK,
    padding: 0,
    ...(Platform.OS === 'web'
      ? ({ outlineStyle: 'none' } as unknown as TextStyle)
      : {}),
  },
  searchClearBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  searchClearText: {
    fontSize: 11.5,
    color: '#7A837E',
    fontWeight: '600',
  },
  quickTagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  quickTagChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25,94,71,0.075)',
  },
  quickTagText: {
    fontSize: 11,
    color: INK_GREEN,
    fontWeight: '500',
  },
  searchCountHint: {
    fontSize: 11.5,
    color: DAWN_SUBTLE,
  },
  searchEmptyBox: {
    paddingVertical: 28,
    alignItems: 'center',
  },
  searchEmptyText: {
    fontSize: 12.5,
    color: DAWN_SUBTLE,
    textAlign: 'center',
  },
  searchResultList: {
    gap: 8,
  },
  searchResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 16,
    backgroundColor: PAPER_SURFACE_SOLID,
    borderWidth: 0.75,
    borderColor: 'rgba(25,40,34,0.07)',
  },
  searchResultCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  searchResultTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  searchResultTitle: {
    fontFamily: DAWN_SERIF,
    flexShrink: 1,
    fontSize: 13.5,
    fontWeight: '700',
    color: DAWN_INK,
  },
  searchHighlight: {
    backgroundColor: 'rgba(238,120,66,0.18)',
    color: '#A84312',
    borderRadius: 3,
  },
  searchResultMeta: {
    fontSize: 11,
    color: DAWN_MUTED,
  },

  // 选书详情 Sheet（2A1 朝霞画廊）
  detailBody: {
    gap: 12,
    paddingBottom: 10,
  },
  detailHeroCard: {
    borderRadius: 20,
    padding: 12,
    backgroundColor: 'rgba(255,255,255,0.78)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    position: 'relative',
    overflow: 'hidden',
  },
  detailHeroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  detailCoverCol: {
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  retryCoverBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderWidth: 1,
    borderColor: 'rgba(25,94,71,0.18)',
  },
  retryCoverBtnText: {
    fontSize: 10.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  detailHeroInfo: {
    flex: 1,
    minWidth: 0,
    gap: 5,
  },
  detailBookTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 16.5,
    fontWeight: '700',
    color: DAWN_INK,
    lineHeight: 22,
  },
  detailBookAuthor: {
    fontSize: 12,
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
    paddingVertical: 2.5,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(0,0,0,0.048)',
  },
  detailMetaChipText: {
    fontSize: 10.5,
    color: '#4A544F',
    fontWeight: '500',
  },
  detailStatusChip: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: radius.pill,
  },
  detailStatusChipShelved: {
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  detailStatusChipCloud: {
    backgroundColor: WARM_ORANGE_SOFT,
  },
  detailStatusChipText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  detailStatusChipTextShelved: {
    color: INK_GREEN,
  },
  detailStatusChipTextCloud: {
    color: '#B95419',
  },
  detailSourceChip: {
    maxWidth: 180,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25,94,71,0.075)',
  },
  detailSourceChipText: {
    fontSize: 10.5,
    fontWeight: '500',
    color: INK_GREEN,
  },
  detailDescBlock: {
    marginTop: 11,
    paddingTop: 10,
    borderTopWidth: 0.75,
    borderTopColor: 'rgba(25,40,34,0.07)',
    gap: 4,
  },
  detailDescHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  detailDescLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#6B7470',
  },
  detailDescToggle: {
    fontSize: 11.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  detailDesc: {
    fontSize: 12,
    color: DAWN_MUTED,
    lineHeight: 18.5,
  },
  // 同名自建笔记与书城原书双入口提示卡
  personalConflictCard: {
    borderRadius: 16,
    backgroundColor: WARM_ORANGE_SOFT,
    borderWidth: 0.75,
    borderColor: 'rgba(238,120,66,0.28)',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  personalConflictCopy: {
    gap: 3,
  },
  personalConflictTitle: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#9C420E',
    lineHeight: 17.5,
  },
  personalConflictDesc: {
    fontSize: 11.5,
    color: '#7B4A27',
    lineHeight: 17,
  },
  personalConflictActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  personalConflictBtn: {
    paddingHorizontal: 12,
    minHeight: 34,
  },
  personalConflictLinkBtn: {
    paddingHorizontal: 6,
    paddingVertical: 6,
  },
  personalConflictLinkText: {
    fontSize: 12,
    fontWeight: '600',
    color: WARM_ORANGE,
  },
  // 详情页推荐实战场景卡
  addToShelf: {
    minHeight: 36, alignSelf: 'flex-start', justifyContent:'center',
    backgroundColor:'#E3F1E9', borderRadius:18, paddingHorizontal:12, marginTop:3,
  },
  addLabel: { fontSize:13, fontWeight:'700', color:INK_GREEN },
  detailFirstPracticeCard: {
    borderRadius: 18,
    backgroundColor: 'rgba(25,94,71,0.055)',
    borderWidth: 0.75,
    borderColor: 'rgba(25,74,59,0.08)',
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 5,
  },
  detailFirstPracticeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  detailFirstPracticeEyebrow: {
    fontSize: 11,
    fontWeight: '600',
    color: INK_GREEN,
  },
  detailFirstPracticeHeading: {
    fontFamily: DAWN_SERIF,
    fontSize: 13.5,
    fontWeight: '700',
    color: DAWN_INK,
    lineHeight: 19.5,
  },
  detailFirstPracticeMethod: {
    fontSize: 11.5,
    color: DAWN_MUTED,
    lineHeight: 17,
  },
  // 详情双按钮（2A1 胶囊）
  detailActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  detailPrimaryPillBtn: {
    flex: 1.16,
    minHeight: 48,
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
  },
  detailSecondaryPillBtn: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 6,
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
    fontSize: 11.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  detailScenarioPrompt: {
    fontFamily: DAWN_SERIF,
    fontSize: 12,
    color: '#3A433E',
    lineHeight: 17.5,
  },

  // 底部折叠技术信息
  techCollapseWrap: {
    borderTopWidth: 0.75,
    borderTopColor: 'rgba(25,40,34,0.07)',
    paddingTop: 10,
    gap: 8,
  },
  techCollapseHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  techCollapseLabel: {
    fontSize: 11.5,
    color: '#7A837E',
    fontWeight: '600',
  },
  techCollapseToggle: {
    fontSize: 11.5,
    color: DAWN_MUTED,
  },
  techMetaGrid: {
    backgroundColor: 'rgba(25,40,34,0.03)',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    gap: 3.5,
  },
  techMetaLine: {
    fontSize: 11,
    color: DAWN_MUTED,
    lineHeight: 16.5,
  },

  // 4 阶段下载校验条（2A1 精修胶囊进度卡）
  stageCard: {
    borderRadius: 16,
    backgroundColor: PAPER_SURFACE_SOLID,
    borderWidth: 0.75,
    borderColor: 'rgba(25,40,34,0.08)',
    paddingHorizontal: 12,
    paddingVertical: 10,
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
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: INK_GREEN,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stageHeaderTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    fontWeight: '600',
    color: INK_GREEN,
  },
  stageHeaderTitleError: {
    color: colors.status.danger,
  },
  stageBytesText: {
    fontSize: 11,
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
    paddingVertical: 3,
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
    fontSize: 10,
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
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25, 40, 34, 0.065)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    gap: 2,
  },
  channelSegmentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 13,
    minHeight: 32,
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
    fontSize: 13.5,
    fontWeight: '600',
    color: '#46524C',
  },
  channelSegmentTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  channelCountBadge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: 9,
    backgroundColor: 'rgba(25, 40, 34, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  channelCountBadgeActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.22)',
  },
  channelCountBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#4B5751',
  },
  channelCountBadgeTextActive: {
    color: '#FFFFFF',
  },
  bookCountPillComic: {
    backgroundColor: COMIC_SLATE_SOFT,
  },
  bookCountPillTextComic: {
    color: COMIC_SLATE,
  },

  sourceStripScroll: {
    marginBottom: 10,
    flexGrow: 0,
  },
  sourceStripContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 2,
    paddingRight: 8,
  },
  sourceQuickPill: {
    maxWidth: 210,
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.88)',
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sourceQuickPillActiveBook: {
    backgroundColor: INK_GREEN_SOFT_SOLID,
    borderColor: 'rgba(25, 94, 71, 0.28)',
  },
  sourceQuickPillActiveComic: {
    backgroundColor: COMIC_SLATE,
    borderColor: COMIC_SLATE,
  },
  sourceQuickPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#48544E',
  },
  sourceQuickPillTextActive: {
    color: INK_GREEN,
    fontWeight: '700',
  },
  sourceQuickPillTextActiveComic: {
    color: '#FFFFFF',
    fontWeight: '700',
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
    fontSize: 11,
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
    fontSize: 12.5,
    lineHeight: 19,
    color: 'rgba(232, 244, 239, 0.78)',
  },
  comicOnboardPresetList: {
    gap: 8,
  },
  comicOnboardPresetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.065)',
    borderWidth: 0.75,
    borderColor: 'rgba(255, 255, 255, 0.12)',
  },
  comicOnboardPresetCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2.5,
  },
  comicOnboardPresetTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#F7FBF9',
  },
  comicOnboardPresetDesc: {
    fontSize: 11.5,
    lineHeight: 16.5,
    color: 'rgba(226, 239, 234, 0.72)',
  },
  comicOnboardPresetActionPill: {
    minWidth: 64,
    height: 32,
    paddingHorizontal: 11,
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
    paddingHorizontal: 13,
    minHeight: 36,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(140, 226, 192, 0.16)',
    borderWidth: 0.75,
    borderColor: 'rgba(140, 226, 192, 0.28)',
  },
  comicOnboardMarketBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#D8F2E6',
  },
  comicOnboardGhostBtn: {
    paddingHorizontal: 12,
    minHeight: 36,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  comicOnboardGhostBtnText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: 'rgba(235, 245, 240, 0.84)',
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
    fontSize: 11,
    fontWeight: '500',
    color: '#4B6E64',
    textAlign: 'center',
  },

  // 筛选空态 & 列表视图
  filterEmptyCard: {
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
    gap: 10,
    borderRadius: 18,
    backgroundColor: PAPER_SURFACE,
    borderColor: CARD_BORDER,
  },
  filterEmptyTitle: {
    fontSize: 13.5,
    color: DAWN_MUTED,
    fontWeight: '500',
  },
  filterResetBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  filterResetBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: INK_GREEN,
  },
  libraryListStack: {
    gap: 9,
  },
  libraryListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 18,
    backgroundColor: PAPER_SURFACE,
    borderWidth: 0.75,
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
    gap: 3,
  },
  libraryListTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: DAWN_INK,
    lineHeight: 20,
  },
  libraryListAuthor: {
    fontSize: 11.5,
    color: DAWN_MUTED,
  },
  libraryListDesc: {
    fontSize: 11.5,
    color: DAWN_SUBTLE,
    lineHeight: 16.5,
  },
  libraryListChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },
  libraryListChipComic: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: COMIC_SLATE,
  },
  libraryListChipComicText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  libraryListChipMuted: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25, 40, 34, 0.055)',
  },
  libraryListChipMutedText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#4B5751',
  },
  libraryListChipShelved: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  libraryListChipShelvedText: {
    fontSize: 10,
    fontWeight: '700',
    color: INK_GREEN,
  },

  // 搜索 Sheet：当前源 / 全源聚合分段条 & 来源分组头
  searchScopeTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25, 40, 34, 0.06)',
    gap: 3,
  },
  searchScopeBtn: {
    flex: 1,
    minHeight: 34,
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
    fontSize: 12.5,
    fontWeight: '600',
    color: '#4A5650',
  },
  searchScopeTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  crossSourceGroupList: {
    gap: 14,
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
    paddingVertical: 3.5,
    borderRadius: radius.pill,
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  crossSourceBadgeComic: {
    backgroundColor: COMIC_SLATE_SOFT,
  },
  crossSourceBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: INK_GREEN,
  },
  crossSourceBadgeTextComic: {
    color: COMIC_SLATE,
  },
  crossSourceGroupCount: {
    fontSize: 11,
    fontWeight: '600',
    color: DAWN_SUBTLE,
  },

  // 详情 Sheet 漫画专属徽章与按钮
  detailComicModeChip: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: radius.pill,
    backgroundColor: COMIC_SLATE,
  },
  detailComicModeChipText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  detailPrimaryPillBtnComic: {
    backgroundColor: COMIC_SLATE,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 6px 18px rgba(18,28,32,0.28)' } as unknown as ViewStyle)
      : {}),
  },

  // 三频道窄屏分段紧凑间距 & 影视频道续播条 / 筛选条样式
  channelSegmentBtnCompact: {
    paddingHorizontal: 9,
    gap: 3,
  },
  videoResumeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: '#172125',
    borderWidth: 0.75,
    borderColor: 'rgba(140, 226, 192, 0.16)',
    borderRadius: 18,
    paddingLeft: 10,
    paddingRight: 9,
    paddingVertical: 7,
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
    fontSize: 10.5,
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
  videoFilterBar: {
    gap: 8,
    padding: 10,
    borderRadius: 16,
    backgroundColor: PAPER_SURFACE,
    borderWidth: 0.75,
    borderColor: CARD_BORDER,
  },
  videoFilterChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  videoFilterChip: {
    minHeight: 30,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25, 40, 34, 0.055)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  videoFilterChipActive: {
    backgroundColor: COMIC_SLATE,
  },
  videoFilterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#48544E',
  },
  videoFilterChipTextActive: {
    color: '#FFFFFF',
  },
  videoFilterBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  videoSortGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexWrap: 'wrap',
  },
  videoSortPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25, 40, 34, 0.045)',
  },
  videoSortPillActive: {
    backgroundColor: INK_GREEN_SOFT_SOLID,
  },
  videoSortPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: DAWN_MUTED,
  },
  videoSortPillTextActive: {
    color: INK_GREEN,
    fontWeight: '700',
  },
  videoFilterCountText: {
    fontSize: 11.5,
    color: DAWN_SUBTLE,
    marginLeft: 4,
  },
  videoViewModeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderRadius: radius.pill,
    backgroundColor: 'rgba(25, 40, 34, 0.06)',
    gap: 2,
  },
  videoViewModeBtn: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  videoViewModeBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  videoViewModeText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: DAWN_MUTED,
  },
  videoViewModeTextActive: {
    color: COMIC_SLATE,
    fontWeight: '700',
  },
});
