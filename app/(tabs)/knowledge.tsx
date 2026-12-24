import { ReadingNoteEditor } from '../../src/components/ReadingNoteEditor';
import { ReviewSchedule } from '../../src/components/ReviewSchedule';
import { buildReviewSchedule } from '../../src/domain/knowledgeEngine';
import { matchingEdition, selectImportSections } from '../../src/application/importSelection';
import { copyTextToClipboard } from '../../src/platform/clipboard';
import { suggestJacketColor } from '../../src/content/jacketLayout';
import { ShelfCoverEditor } from '../../src/components/ShelfCoverEditor';
import { ShelfStart } from '../../src/components/ShelfStart';
import { useCoverTransition } from '../../src/components/useCoverTransition';
import { PersonalJacket } from '../../src/components/PersonalJacket';
import {
  isComicBook,
  resolveComicImageUrlForWeb,
} from '../../src/components/reader/comicManifest';
import { prepareSpokenReading } from '../../src/state/prepareSpokenReading';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import type {
  PreviewDocumentCard,
  PreviewDocumentImportResult,
} from '../../src/application';
import {
  BOOK_COVER_PALETTE,
  Badge,
  BookCover,
  BookIcon,
  BookmarkIcon,
  CheckIcon,
  ChevronIcon,
  CopyIcon,
  GhostButton,
  LockIcon,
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
import { SCENARIOS } from '../../src/content/scenarios';
import {
  DIMENSION_META,
  type Dimension,
  type KnowledgeItem,
} from '../../src/domain/types';
import { pickDocument } from '../../src/platform/filePicker';
import {
  LIBRARY_TOPICS,
  resolveFirstQuizQuestionMeta,
  useAppStore,
  type BookPrivacyScope,
  type EnhancedBookShelfItem,
} from '../../src/state/useAppStore';
import { colors, dawnPalette, radius, resolveTouchHitSlop, typography, type AppSurfacePalette } from '../../src/theme/tokens';
import { useAppTheme } from '../../src/components/useAppTheme';

// 3B1 墨韵书房 Pro（Study Gallery Pro）字体与静态书封兼容常量
const PAPER_CANVAS = dawnPalette.canvas;
const INK_GREEN = dawnPalette.pine;
const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;

const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};

const DAWN_SHELF_CSS_ID = 'lumitalk-dawn-shelf-3b1-css';
function ensureWebDawnShelfCss(): void {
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
  if (doc.getElementById(DAWN_SHELF_CSS_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = DAWN_SHELF_CSS_ID;
  styleEl.textContent = `
@keyframes dawn3b1DotBreath {
  0%, 100% { transform: scale(1); opacity: 0.92; }
  50% { transform: scale(1.38); opacity: 0.45; }
}
@keyframes dawn3b1HeroSheen {
  0% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  16% { opacity: 0.48; }
  40% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
@keyframes dawn3b1Wiggle {
  0%, 100% { transform: rotate(0); }
  26% { transform: rotate(-1.35deg); }
  72% { transform: rotate(1.35deg); }
}
@keyframes dawn3b1CardRise {
  from { opacity: 0; transform: translateY(12px) scale(0.96); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
[data-dawn3b1-dot="1"] {
  animation: dawn3b1DotBreath 2.6s ease-in-out infinite;
}
[data-dawn3b1-sheen="1"] {
  animation: dawn3b1HeroSheen 6.8s ease-in-out infinite;
}
[data-dawn3b1-wiggle="1"] {
  animation: dawn3b1Wiggle 0.41s ease-in-out 1;
}
[data-dawn3b1-stagger="1"] {
  animation: dawn3b1CardRise 0.42s cubic-bezier(0.22, 1.12, 0.36, 1) both;
}
[data-dawn3b1-book="1"] [data-dawn3b1-3d="angled"] {
  transform: perspective(380px) rotateY(-10deg) rotateX(1.2deg);
  transition: transform 0.42s cubic-bezier(0.22, 1.12, 0.36, 1), box-shadow 0.42s cubic-bezier(0.22, 1, 0.36, 1);
}
[data-dawn3b1-book="1"]:hover [data-dawn3b1-3d="angled"] {
  transform: perspective(380px) rotateY(-3deg) rotateX(0deg) translateY(-5px) scale(1.03);
}
[data-dawn3b1-book="1"]:hover [data-dawn3b1-shadow="1"] {
  transform: scaleX(0.84);
  opacity: 0.52;
}
@media (prefers-reduced-motion: reduce) {
  [data-dawn3b1-dot="1"],
  [data-dawn3b1-sheen="1"],
  [data-dawn3b1-wiggle="1"],
  [data-dawn3b1-stagger="1"] {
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
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#143B2E';
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

interface Study3DBookCoverProps {
  width: number;
  height: number;
  coverUri?: string | null;
  coverColor: string;
  coverAccent?: string;
  title: string;
  guide?: boolean;
  progressPercent?: number;
  angled?: boolean;
  showRibbon?: boolean;
  showSeatShadow?: boolean;
  manageBadge?: boolean;
  selected?: boolean;
  localOnlyBadge?: boolean;
}

function Study3DBookCover({
  width,
  height,
  coverUri,
  coverColor,
  coverAccent = '#F3D9A6',
  title,
  progressPercent = 0,
  angled = true,
  showRibbon = true,
  showSeatShadow = false,
  manageBadge = false,
  selected = false,
  localOnlyBadge = false,
}: Study3DBookCoverProps): React.JSX.Element {
  const rawCoverUri = coverUri?.trim() ?? '';
  const [proxyFallback, setProxyFallback] = useState(false);
  useEffect(() => {
    setProxyFallback(false);
  }, [rawCoverUri]);
  const normalizedUri =
    Platform.OS === 'web'
      ? resolveComicImageUrlForWeb(rawCoverUri, { forceProxy: proxyFallback })
      : rawCoverUri;
  const isGenericExternalCover = /gutenberg\.org\/cache\/epub\/\d+\/pg\d+\.cover\./i.test(
    normalizedUri
  );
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
  const showRealImage =
    normalizedUri.length > 0 && !imageFailed && !isGenericExternalCover;
  const midColor = darkenHex(coverColor, 0.68);
  const darkColor = darkenHex(coverColor, 0.42);
  const webBoxShadow = angled
    ? '-6px 11px 18px rgba(18,28,24,0.19), 1px 2px 5px rgba(18,28,24,0.09), inset 3.5px 0 6px rgba(0,0,0,0.28), inset 4.5px 0 1px rgba(255,255,255,0.26)'
    : '0 8px 16px rgba(18,28,24,0.15), 0 2px 4px rgba(18,28,24,0.07), inset 3px 0 5px rgba(0,0,0,0.26), inset 4px 0 1px rgba(255,255,255,0.24)';

  const { isDark: isBookDark, palette: bookPalette } = useAppTheme();
  const web3dAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { dawn3b13d: angled ? 'angled' : 'flat' } } as Record<string, unknown>)
      : {};
  const webShadowAttr =
    Platform.OS === 'web'
      ? ({ dataSet: { dawn3b1Shadow: '1' } } as Record<string, unknown>)
      : {};

  return (
    <View style={[studyBookStyles.studyBookOuter, { width: width + 4 }]}>
      <View
        {...web3dAttr}
        style={[
          studyBookStyles.studyBookBody,
          { width, height, backgroundColor: coverColor },
          manageBadge && selected
            ? {
                borderWidth: 2,
                borderColor: bookPalette.pine,
              }
            : isBookDark
              ? {
                  borderWidth: 0.75,
                  borderColor: 'rgba(255, 255, 255, 0.16)',
                }
              : null,
          Platform.OS === 'web'
            ? ({
                backgroundImage: `linear-gradient(150deg, ${coverColor} 0%, ${midColor} 60%, ${darkColor} 100%)`,
                boxShadow: isBookDark
                  ? `${webBoxShadow}, 0 0 18px ${hexToRgba(coverColor, 0.24)}`
                  : webBoxShadow,
              } as unknown as ViewStyle)
            : studyBookStyles.studyBookNativeShadow,
        ]}
      >
        <View
          pointerEvents="none"
          style={[
            studyBookStyles.studyBookPageEdge,
            Platform.OS === 'web'
              ? ({
                  backgroundImage:
                    'repeating-linear-gradient(180deg, #F8F2E8 0px, #F8F2E8 1px, #DFD4C3 1px, #DFD4C3 2px)',
                  boxShadow: '1.5px 1.5px 3px rgba(0,0,0,0.13)',
                } as unknown as ViewStyle)
              : null,
          ]}
        />

        <View style={studyBookStyles.studyBookInnerClip}>
          {!showRealImage || !imageLoaded ? (
            <PersonalJacket title={title} color={coverColor} accent={coverAccent}
              imprint={progressPercent > 0 ? `已读 ${progressPercent}%` : undefined}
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

          <View pointerEvents="none" style={studyBookStyles.studyBookSpineOverlay}>
            <View style={studyBookStyles.studyBookSpineDark} />
            <View style={studyBookStyles.studyBookSpineLight} />
          </View>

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

        {showRibbon ? (
          <View
            pointerEvents="none"
            style={[
              studyBookStyles.studyBookRibbon,
              Platform.OS === 'web'
                ? ({
                    backgroundImage: 'linear-gradient(180deg, #F0C77E 0%, #B87B28 100%)',
                    clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%)',
                  } as unknown as ViewStyle)
                : null,
            ]}
          />
        ) : null}

        {manageBadge ? (
          <View
            style={[
              studyBookStyles.studyManageCheckBadge,
              selected && [
                studyBookStyles.studyManageCheckBadgeSelected,
                { backgroundColor: bookPalette.pineDark },
              ],
            ]}
          >
            {selected ? <CheckIcon size={12} color="#FFFFFF" /> : null}
          </View>
        ) : localOnlyBadge ? (
          <View
            style={[
              studyBookStyles.studyLocalLockBadge,
              { borderColor: bookPalette.canvas },
            ]}
            accessibilityLabel="仅本机零外发"
          >
            <LockIcon size={8} color="#FFFFFF" />
          </View>
        ) : null}
      </View>

      {showSeatShadow ? (
        <View
          {...webShadowAttr}
          pointerEvents="none"
          style={[
            studyBookStyles.studyBookSeatShadow,
            { width: Math.round(width * 0.94), height: 7 },
            Platform.OS === 'web'
              ? ({
                  backgroundImage: isBookDark
                    ? 'radial-gradient(ellipse at center, rgba(0,0,0,0.52) 0%, rgba(0,0,0,0) 76%)'
                    : 'radial-gradient(ellipse at center, rgba(24,30,26,0.28) 0%, rgba(24,30,26,0) 76%)',
                  transition: 'transform 0.42s cubic-bezier(0.22, 1.12, 0.36, 1), opacity 0.42s ease',
                } as unknown as ViewStyle)
              : null,
          ]}
        />
      ) : null}
    </View>
  );
}

type MainTabKey = 'shelf' | 'notes' | 'guides';
type GuidesSubKey = 'quiz' | 'scenarios';
type ImportSourceMode = 'file' | 'paste';
type ShelfSortKey = 'recent' | 'progress' | 'title';

const SHELF_SORT_OPTIONS: readonly { key: ShelfSortKey; label: string }[] = [
  { key: 'recent', label: '最近' },
  { key: 'progress', label: '进度' },
  { key: 'title', label: '书名' },
];

import { getNativePrefsStorage } from '../../src/infrastructure/storage/nativePrefsStorage';

const HIDDEN_SHELF_BOOKS_STORAGE_KEY = 'lumitalk.shelf.hiddenBookIds.v1';
let memoryHiddenShelfBookIds: string[] = [];

function getHiddenShelfStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    const ls = (
      globalThis as {
        localStorage?: {
          getItem?: (k: string) => string | null;
          setItem?: (k: string, v: string) => void;
          removeItem?: (k: string) => void;
        };
      }
    ).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function' && typeof ls.removeItem === 'function') {
      return ls as Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
    }
  } catch {
    // ignore storage errors on native / restricted environments
  }
  return getNativePrefsStorage();
}

function loadHiddenShelfBookIds(): string[] {
  try {
    const ls = getHiddenShelfStorage();
    if (ls) {
      const raw = ls.getItem(HIDDEN_SHELF_BOOKS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const clean = parsed.filter(
            (id): id is string => typeof id === 'string' && id.trim().length > 0
          );
          memoryHiddenShelfBookIds = clean;
          return clean;
        }
      }
      memoryHiddenShelfBookIds = [];
      return [];
    }
  } catch {
    // ignore storage errors on native / restricted environments
  }
  return [...memoryHiddenShelfBookIds];
}

function persistHiddenShelfBookIds(ids: readonly string[]): void {
  memoryHiddenShelfBookIds = [...ids];
  try {
    const ls = getHiddenShelfStorage();
    if (ls) {
      if (ids.length === 0) ls.removeItem(HIDDEN_SHELF_BOOKS_STORAGE_KEY);
      else ls.setItem(HIDDEN_SHELF_BOOKS_STORAGE_KEY, JSON.stringify(ids));
    }
  } catch {
    // ignore storage errors on native / restricted environments
  }
}

function chunkIntoRows<T>(items: readonly T[], cols: number): T[][] {
  const safeCols = Math.max(1, cols);
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += safeCols) {
    rows.push(items.slice(i, i + safeCols));
  }
  return rows;
}

interface PickedLocalFilePayload {
  bytes: Uint8Array;
  fileName: string;
  mimeType?: string;
}

interface PreviewChapterGroup {
  key: string;
  chapterIndex: number;
  chapterTitle: string;
  cards: PreviewDocumentCard[];
}

interface ImportedBookSuccessInfo {
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  bookCoverColor: string;
  bookCoverAccent: string;
  bookCoverUri?: string | null;
  categoryLabel: string;
  totalRealChapters: number;
  createdCount: number;
  skippedCount: number;
  localOnly: boolean;
}

interface ResolvedBookmarkEntry {
  key: string;
  bookId: string;
  bookTitle: string;
  cardId: string;
  chapterTitle: string;
  sectionTitle: string;
}

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap' } as unknown as TextStyle)
    : undefined;

function mapRouteTabParam(raw?: string): {
  main: MainTabKey;
  guidesSub?: GuidesSubKey;
} {
  const val = (raw ?? '').trim().toLowerCase();
  if (val === 'notes' || val === 'cards' || val === 'bookmarks') {
    return { main: 'notes' };
  }
  if (val === 'guides' || val === 'quiz' || val === 'quiz-list') {
    return { main: 'guides', guidesSub: 'quiz' };
  }
  if (val === 'scenarios') {
    return { main: 'guides', guidesSub: 'scenarios' };
  }
  return { main: 'shelf' };
}

function resolveCoverAccentForColor(colorHex: string): string {
  const matched = BOOK_COVER_PALETTE.find(
    (opt) => opt.coverColor.toLowerCase() === colorHex.toLowerCase()
  );
  return matched?.coverAccent ?? '#FCE8D5';
}

function getPrivacyBadgeMeta(scope: BookPrivacyScope): {
  label: string;
  tone: 'neutral' | 'sage' | 'warm';
} {
  switch (scope) {
    case 'all_local':
      return { label: '仅本机', tone: 'neutral' };
    case 'partial_local':
      return { label: '部分本机', tone: 'warm' };
    case 'public':
    default:
      return { label: '公开', tone: 'sage' };
  }
}

type ShelfBookOriginKind = 'booksource' | 'personal_note' | 'builtin';

function getShelfBookOriginMeta(
  book: Pick<EnhancedBookShelfItem, 'id' | 'source'>
): {
  kind: ShelfBookOriginKind;
  label: '书城原书' | '我的笔记' | '晴语精读';
  tone: 'sage' | 'warm' | 'neutral';
} {
  if (book.id.startsWith('booksource:')) {
    return { kind: 'booksource', label: '书城原书', tone: 'sage' };
  }
  if (book.source === 'builtin') {
    return { kind: 'builtin', label: '晴语精读', tone: 'neutral' };
  }
  return { kind: 'personal_note', label: '我的笔记', tone: 'warm' };
}

function isRiskyWarning(warning: string): boolean {
  return (
    warning.includes('PDF_PARTIAL_EXTRACTION_WARNING') ||
    warning.includes('部分页面未完整解析') ||
    warning.includes('PDF_FALLBACK_STREAM_SCAN_WARNING') ||
    warning.includes('兜底全流扫描') ||
    warning.includes('未能解析该 PDF 的标准页面树结构') ||
    warning.includes('PDF_UNSUPPORTED_ENCODING_WARNING') ||
    warning.includes('暂不支持的编码滤镜') ||
    warning.includes('最新修订对象流解压失败') ||
    warning.includes('EPUB_DRM_WARNING') ||
    warning.includes('META-INF/encryption.xml') ||
    warning.includes('DRM 保护')
  );
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function groupPreviewCardsByRealChapter(
  cards: readonly PreviewDocumentCard[]
): PreviewChapterGroup[] {
  const map = new Map<string, PreviewChapterGroup>();
  const ordered: PreviewChapterGroup[] = [];

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]!;
    const chIdx =
      card.chapterIndex && card.chapterIndex > 0 ? card.chapterIndex : i + 1;
    const chTitle =
      card.chapterTitle?.trim() || card.sectionTitle?.trim() || `第 ${chIdx} 章`;
    const key =
      card.chapterId?.trim() ||
      (card.chapterIndex && card.chapterIndex > 0
        ? `ch-${card.chapterIndex}`
        : `sec-${i}`);

    let group = map.get(key);
    if (!group) {
      group = {
        key,
        chapterIndex: chIdx,
        chapterTitle: chTitle,
        cards: [],
      };
      map.set(key, group);
      ordered.push(group);
    }
    group.cards.push(card);
  }

  return ordered;
}

export default function ShelfAndNotesScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{
    tab?: string | string[];
    openImport?: string | string[];
  }>();
  const rawTabParam = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const rawOpenImportParam = Array.isArray(params.openImport)
    ? params.openImport[0]
    : params.openImport;
  const reduceMotion = useReduceMotion();
  const { isWide, isCompact, width } = useResponsiveLayout();
  const { isDark: isObsidianTheme, palette: activePalette } = useAppTheme();
  const styles = useMemo(() => createStyles(activePalette, isObsidianTheme), [activePalette, isObsidianTheme]);
  const shelfColumns = width >= 1120 ? 5 : width >= 760 ? 4 : 3;

  // 3B1 动效：3 段滑块指示条 + 抽屉景深缩放
  const segIndexAnim = useRef(new Animated.Value(0)).current;
  const surfaceDepthAnim = useRef(new Animated.Value(0)).current;
  const [segTrackWidth, setSegTrackWidth] = useState<number>(0);

  useEffect(() => {
    ensureWebDawnShelfCss();
  }, []);

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const todayDate = useAppStore((s) => s.todayDate);

  const bookShelf = useAppStore((s) => s.bookShelf);
  const readingProgressByBook = useAppStore((s) => s.readingProgressByBook);
  const readingNotes = useAppStore((s) => s.readingNotes);
  const favoriteReplies = useAppStore((s) => s.favoriteReplies);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const dailyStudyQueue = useAppStore((s) => s.dailyStudyQueue);
  const curriculumProgress = useAppStore((s) => s.curriculumProgress);

  const [editingNote, setEditingNote] = useState<(typeof readingNotes)[number] | null>(null);
  const toggleBookCardBookmark = useAppStore((s) => s.toggleBookCardBookmark);
  const saveBookReadingPosition = useAppStore((s) => s.saveBookReadingPosition);
  const deleteBookFromShelf = useAppStore((s) => s.deleteBookFromShelf);
  const deleteBooksFromShelf = useAppStore((s) => s.deleteBooksFromShelf);
  const removeFavoriteReply = useAppStore((s) => s.removeFavoriteReply);
  const previewDocumentImport = useAppStore((s) => s.previewDocumentImport);
  const commitDocumentImport = useAppStore((s) => s.commitDocumentImport);
  const shuffleTodayStudyCard = useAppStore((s) => s.shuffleTodayStudyCard);
  const getFirstQuizPreviewMeta = useAppStore(
    (s) => s.getFirstQuizPreviewMeta
  );
  const setVoiceMode = useAppStore((s) => s.setVoiceMode);
  const selectKnowledge = useAppStore((s) => s.selectKnowledge);
  const selectDialogueBookTarget = useAppStore(
    (s) => s.selectDialogueBookTarget
  );
  const showToast = useAppStore((s) => s.showToast);

  const initialTabs = mapRouteTabParam(rawTabParam);
  const [mainTab, setMainTab] = useState<MainTabKey>(initialTabs.main);
  const [guidesSubTab, setGuidesSubTab] = useState<GuidesSubKey>(
    initialTabs.guidesSub ?? 'quiz'
  );
  const [noteView, setNoteView] = useState<'all' | 'notes' | 'bookmarks' | 'saved' | 'review'>('all');
  const [shelfSearch, setShelfSearch] = useState('');
  const [shelfSort, setShelfSort] = useState<ShelfSortKey>('recent');
  const [shelfManageMode, setShelfManageMode] = useState(false);
  const [selectedManageBookIds, setSelectedManageBookIds] = useState<string[]>([]);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchDeleteNotes, setBatchDeleteNotes] = useState(true);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [hiddenBookIds, setHiddenBookIds] = useState<string[]>(() =>
    loadHiddenShelfBookIds()
  );
  const [actionMenuBook, setActionMenuBook] =
    useState<EnhancedBookShelfItem | null>(null);
  const [editingCover, setEditingCover] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleteBookNotes, setDeleteBookNotes] = useState(true);
  const [deletingBook, setDeletingBook] = useState(false);
  const closeBookActions = () => {
    setEditingCover(false);
    setConfirmingDelete(false);
    setDeleteBookNotes(true);
    setActionMenuBook(null);
  };
  const [pinningBook, setPinningBook] = useState(false);
  const [shufflingStudy, setShufflingStudy] = useState(false);
  const openImportHandledRef = useRef(false);

  // 本地导入抽屉状态（严格保留 bytes/fileName/mimeType，默认零外发本地即时阅读）
  const [importOpen, setImportOpen] = useState(false);
  const [importSourceMode, setImportSourceMode] =
    useState<ImportSourceMode>('file');
  const [pickedLocalFile, setPickedLocalFile] =
    useState<PickedLocalFilePayload | null>(null);
  const [importTitle, setImportTitle] = useState('');
  const [importAuthor, setImportAuthor] = useState('');
  const [importDim, setImportDim] = useState<Dimension>('empathy');
  const [manualColor, setManualColor] = useState<string | null>(null);
  const [importRawText, setImportRawText] = useState('');
  const [pickerNotice, setPickerNotice] = useState<string | null>(null);
  const activeText = useAppStore((s) => s.activeEndpoint);
  const hasTextKey = useAppStore((s) => s.activeEndpointHasApiKey);
  const canRefine = Boolean(activeText && (!activeText.requiresApiKey || hasTextKey));
  const serviceHost = useMemo(() => {
    if (!activeText) return '';
    try { return new URL(activeText.baseUrl).host; } catch { return activeText.name; }
  }, [activeText]);
  const [localOnly, setLocalOnly] = useState(true);
  const [completedSections, setCompletedSections] = useState(0);
  const [refineError, setRefineError] = useState('');
  const importJob = useRef<AbortController | null>(null);
  const reopenAfterSettings = useRef(false);
  useFocusEffect(React.useCallback(() => {
    if (reopenAfterSettings.current) {
      reopenAfterSettings.current = false;
      setImportOpen(true);
    }
    return () => { importJob.current?.abort(); };
  }, []));
  const [localOnlyLockedByRisk, setLocalOnlyLockedByRisk] = useState(false);
  const [pickingFile, setPickingFile] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [importPreview, setImportPreview] =
    useState<PreviewDocumentImportResult | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importedSuccess, setImportedSuccess] =
    useState<ImportedBookSuccessInfo | null>(null);

  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  useEffect(() => {
    if (!rawTabParam) return;
    const mapped = mapRouteTabParam(rawTabParam);
    setMainTab(mapped.main);
    if (mapped.guidesSub) {
      setGuidesSubTab(mapped.guidesSub);
    }
  }, [rawTabParam]);

  // 接线 ?openImport=1 自动拉起本地图书导入弹窗（单次进入仅触发一次）
  useEffect(() => {
    if (rawOpenImportParam === '1') {
      if (!openImportHandledRef.current) {
        openImportHandledRef.current = true;
        setMainTab('shelf');
        setImportedSuccess(null);
        setImportOpen(true);
      }
    } else {
      openImportHandledRef.current = false;
    }
  }, [rawOpenImportParam]);

  const hiddenBookIdSet = useMemo(
    () => new Set(hiddenBookIds),
    [hiddenBookIds]
  );

  const allUserBooks = useMemo(
    () => bookShelf.filter((b) => b.source === 'user'),
    [bookShelf]
  );

  const importCoverColor = useMemo(() =>
    manualColor ?? suggestJacketColor(allUserBooks.filter(book => !hiddenBookIdSet.has(book.id)), BOOK_COVER_PALETTE),
    [manualColor, allUserBooks, hiddenBookIdSet]
  );

  const hiddenUserBooksCount = useMemo(
    () => allUserBooks.filter((b) => hiddenBookIdSet.has(b.id)).length,
    [allUserBooks, hiddenBookIdSet]
  );

  // 1. 我的书架：仅展示用户真实下载/导入且未移出的图书，支持最近阅读 / 阅读进度 / 书名排序
  const userBooks = useMemo(() => {
    const list = allUserBooks.filter((b) => !hiddenBookIdSet.has(b.id));
    const q = shelfSearch.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          (b) =>
            b.title.toLowerCase().includes(q) ||
            b.author.toLowerCase().includes(q) ||
            b.categoryLabel.toLowerCase().includes(q)
        )
      : list;
    return [...filtered].sort((a, b) => {
      if (shelfSort === 'progress') {
        if (b.readProgressPercent !== a.readProgressPercent) {
          return b.readProgressPercent - a.readProgressPercent;
        }
        if (b.readCardsCount !== a.readCardsCount) {
          return b.readCardsCount - a.readCardsCount;
        }
      } else if (shelfSort === 'title') {
        const cmp = a.title.localeCompare(b.title, 'zh-Hans-CN');
        if (cmp !== 0) return cmp;
      }
      const timeA =
        readingProgressByBook[a.id]?.updatedAt || a.lastUpdatedAt || '';
      const timeB =
        readingProgressByBook[b.id]?.updatedAt || b.lastUpdatedAt || '';
      if (timeA !== timeB) return timeB.localeCompare(timeA);
      return a.id.localeCompare(b.id);
    });
  }, [allUserBooks, hiddenBookIdSet, shelfSearch, shelfSort, readingProgressByBook]);

  // 3B1 墨韵书房 Pro：「正在精读」主卡书（仅非管理态 & 非搜索态抽离为顶部大卡，与下方搁板自动错开零重复）
  const activeHeroBook = useMemo<EnhancedBookShelfItem | null>(() => {
    if (shelfManageMode || shelfSearch.trim().length > 0) return null;
    if (userBooks.length === 0) return null;
    // 默认取最近读过排在首位的书作为「正在精读」主书
    const byRecent = [...userBooks].sort((a, b) => {
      const timeA =
        readingProgressByBook[a.id]?.updatedAt || a.lastUpdatedAt || '';
      const timeB =
        readingProgressByBook[b.id]?.updatedAt || b.lastUpdatedAt || '';
      if (timeA !== timeB) return timeB.localeCompare(timeA);
      return a.id.localeCompare(b.id);
    });
    return byRecent[0] ?? userBooks[0] ?? null;
  }, [shelfManageMode, shelfSearch, userBooks, readingProgressByBook]);

  const shelfLedgeBooks = useMemo(() => {
    if (!activeHeroBook) return userBooks;
    return userBooks.filter((b) => b.id !== activeHeroBook.id);
  }, [userBooks, activeHeroBook]);

  const shelfBookRows = useMemo(
    () => chunkIntoRows(shelfLedgeBooks, shelfColumns),
    [shelfLedgeBooks, shelfColumns]
  );

  const selectedManageBookIdSet = useMemo(
    () => new Set(selectedManageBookIds),
    [selectedManageBookIds]
  );

  const selectedManageBooks = useMemo(
    () => userBooks.filter((b) => selectedManageBookIdSet.has(b.id)),
    [userBooks, selectedManageBookIdSet]
  );

  const allVisibleBooksSelected =
    userBooks.length > 0 && selectedManageBooks.length === userBooks.length;

  const isAnySheetOpen = actionMenuBook !== null || importOpen || batchDeleteOpen;
  const mainTabIndex = mainTab === 'shelf' ? 0 : mainTab === 'notes' ? 1 : 2;

  useEffect(() => {
    if (reduceMotion) {
      segIndexAnim.setValue(mainTabIndex);
      return;
    }
    const anim = Animated.spring(segIndexAnim, {
      toValue: mainTabIndex,
      damping: 20,
      stiffness: 240,
      mass: 0.72,
      useNativeDriver: Platform.OS !== 'web',
    });
    anim.start();
    return () => anim.stop();
  }, [mainTabIndex, reduceMotion, segIndexAnim]);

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

  const quizCandidateCards = useMemo(() => {
    const seen = new Set<string>();
    const list: KnowledgeItem[] = [];
    for (const rec of dailyStudyQueue) {
      if (!seen.has(rec.item.id)) {
        seen.add(rec.item.id);
        list.push(rec.item);
      }
    }
    for (const item of knowledgeItems) {
      if (list.length >= 12) break;
      if (!seen.has(item.id)) {
        seen.add(item.id);
        list.push(item);
      }
    }
    return list.slice(0, 12);
  }, [dailyStudyQueue, knowledgeItems]);

  const knowledgeMap = useMemo(() => {
    const map = new Map<string, KnowledgeItem>();
    for (const item of knowledgeItems) {
      map.set(item.id, item);
    }
    return map;
  }, [knowledgeItems]);

  // 聚合所有已打书签的章节（来源 readingProgressByBook[bookId].bookmarkedCardIds）
  const resolvedBookmarks = useMemo<ResolvedBookmarkEntry[]>(() => {
    const entries: ResolvedBookmarkEntry[] = [];
    const shelfById = new Map<string, EnhancedBookShelfItem>();
    for (const b of bookShelf) {
      shelfById.set(b.id, b);
    }
    for (const [bookId, prog] of Object.entries(readingProgressByBook)) {
      const ids = prog.bookmarkedCardIds ?? [];
      if (ids.length === 0) continue;
      const book = shelfById.get(bookId);
      for (const cardId of ids) {
        let chapterTitle = '';
        let sectionTitle = '';
        if (book) {
          for (const ch of book.chapters) {
            const card = ch.cards.find((c) => c.id === cardId);
            if (card) {
              chapterTitle = ch.chapterTitle;
              sectionTitle = card.sectionTitle?.trim() || card.title;
              break;
            }
          }
        }
        if (!sectionTitle) {
          const kb = knowledgeMap.get(cardId);
          chapterTitle = kb?.chapterTitle?.trim() || prog.chapterTitle || '';
          sectionTitle = kb?.sectionTitle?.trim() || kb?.title || '已收藏章节';
        }
        entries.push({
          key: `${bookId}:${cardId}`,
          bookId,
          bookTitle: book?.title || knowledgeMap.get(cardId)?.bookTitle || '我的图书',
          cardId,
          chapterTitle: chapterTitle || '章节书签',
          sectionTitle,
        });
      }
    }
    return entries;
  }, [readingProgressByBook, bookShelf, knowledgeMap]);

  const reviewPlan = useMemo(() => buildReviewSchedule(
    knowledgeItems, todayDate, dailyStudyQueue.filter(r => r.kind === 'review').map(r => r.item.id)
  ), [dailyStudyQueue, knowledgeItems, todayDate]);
  const reviewCount = reviewPlan.due.length + reviewPlan.upcoming.length;
  const noteCount = readingNotes.length + resolvedBookmarks.length + favoriteReplies.length;

  const scenarioProgressMap = useMemo(() => {
    const map = new Map<string, { attempts: number; completed: boolean }>();
    for (const prog of curriculumProgress) {
      if (prog.itemType === 'scenario') {
        map.set(prog.itemId, {
          attempts: prog.attempts,
          completed: prog.status === 'completed' || prog.attempts > 0,
        });
      }
    }
    return map;
  }, [curriculumProgress]);

  const primaryGuideQuizCard = useMemo(() => {
    const reviewRec = dailyStudyQueue.find((r) => r.kind === 'review')?.item;
    const newRec = dailyStudyQueue.find((r) => r.kind === 'new')?.item;
    return reviewRec ?? newRec ?? knowledgeItems[0] ?? null;
  }, [dailyStudyQueue, knowledgeItems]);

  const openBookAtCard = (
    bookId: string,
    cardId?: string | null,
    options?: { openToc?: boolean }
  ) => {
    const cleanCard = cardId?.trim() || '';
    const queryParts: string[] = [];
    if (cleanCard) {
      queryParts.push(`cardId=${encodeURIComponent(cleanCard)}`);
    }
    if (options?.openToc) {
      queryParts.push('openToc=1');
    }
    const href = (
      queryParts.length > 0
        ? `/book/${encodeURIComponent(bookId)}?${queryParts.join('&')}`
        : `/book/${encodeURIComponent(bookId)}`
    ) as Href;
    router.push(href);
  };

  const resolveBookTargetCard = (book: EnhancedBookShelfItem) => {
    const savedProg = readingProgressByBook[book.id];
    const cardId =
      savedProg?.cardId?.trim() ||
      book.readingContinueCard?.id ||
      book.practiceCard?.id ||
      book.continueCard?.id ||
      book.chapters[0]?.cards[0]?.id ||
      '';
    const chapterIndex =
      typeof savedProg?.chapterIndex === 'number' && savedProg.chapterIndex > 0
        ? savedProg.chapterIndex
        : book.readingContinueChapter?.chapterIndex ||
          book.chapters[0]?.chapterIndex ||
          1;
    const chapterTitle =
      savedProg?.chapterTitle?.trim() ||
      book.readingContinueChapter?.chapterTitle?.trim() ||
      book.chapters[0]?.chapterTitle ||
      '第 1 章';
    const scrollOffset = savedProg?.scrollOffset;
    return { cardId, chapterIndex, chapterTitle, scrollOffset };
  };

  const handlePinBookToTop = async (book: EnhancedBookShelfItem) => {
    if (pinningBook) return;
    setPinningBook(true);
    try {
      const { cardId, chapterIndex, chapterTitle, scrollOffset } =
        resolveBookTargetCard(book);
      if (cardId) {
        await saveBookReadingPosition({
          bookId: book.id,
          cardId,
          chapterIndex,
          chapterTitle,
          scrollOffset,
        });
      }
      setShelfSort('recent');
      setActionMenuBook(null);
      showToast(`已将《${book.title}》置顶为当前继续阅读`, 'success');
    } finally {
      setPinningBook(false);
    }
  };

  const handleRemoveBookFromShelf = (book: EnhancedBookShelfItem) => {
    const next = Array.from(new Set([...hiddenBookIds, book.id]));
    setHiddenBookIds(next);
    persistHiddenShelfBookIds(next);
    closeBookActions();
    showToast(`已隐藏《${book.title}》（保留本机数据，可在管理模式恢复）`, 'info');
  };

  const handleConfirmDeleteBook = async (book: EnhancedBookShelfItem) => {
    if (deletingBook) return;
    setDeletingBook(true);
    try {
      await deleteBookFromShelf(book.id, { deleteNotes: deleteBookNotes });
      setSelectedManageBookIds((prev) => prev.filter((id) => id !== book.id));
      if (hiddenBookIds.includes(book.id)) {
        const nextHidden = hiddenBookIds.filter((id) => id !== book.id);
        setHiddenBookIds(nextHidden);
        persistHiddenShelfBookIds(nextHidden);
      }
      closeBookActions();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '删除失败，请稍后重试。',
        'error'
      );
    } finally {
      setDeletingBook(false);
    }
  };

  const toggleManageBookSelection = (bookId: string) => {
    setSelectedManageBookIds((prev) =>
      prev.includes(bookId)
        ? prev.filter((id) => id !== bookId)
        : [...prev, bookId]
    );
  };

  const handleToggleSelectAllBooks = () => {
    if (allVisibleBooksSelected) {
      setSelectedManageBookIds([]);
    } else {
      setSelectedManageBookIds(userBooks.map((b) => b.id));
    }
  };

  const handleBatchHideSelectedBooks = () => {
    if (selectedManageBooks.length === 0) return;
    const ids = selectedManageBooks.map((b) => b.id);
    const next = Array.from(new Set([...hiddenBookIds, ...ids]));
    setHiddenBookIds(next);
    persistHiddenShelfBookIds(next);
    setSelectedManageBookIds([]);
    showToast(
      `已隐藏选中的 ${ids.length} 本书（保留本机数据，管理模式可恢复）`,
      'info'
    );
  };

  const handleConfirmBatchDeleteBooks = async () => {
    if (batchDeleting || selectedManageBooks.length === 0) return;
    const targetIds = selectedManageBooks.map((b) => b.id);
    setBatchDeleting(true);
    try {
      await deleteBooksFromShelf(targetIds, { deleteNotes: batchDeleteNotes });
      const targetIdSet = new Set(targetIds);
      if (hiddenBookIds.some((id) => targetIdSet.has(id))) {
        const nextHidden = hiddenBookIds.filter((id) => !targetIdSet.has(id));
        setHiddenBookIds(nextHidden);
        persistHiddenShelfBookIds(nextHidden);
      }
      setSelectedManageBookIds([]);
      setBatchDeleteOpen(false);
      setBatchDeleteNotes(true);
      if (userBooks.length <= targetIds.length) {
        setShelfManageMode(false);
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '批量删除失败，请稍后重试。',
        'error'
      );
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleRestoreHiddenBooks = () => {
    setHiddenBookIds([]);
    persistHiddenShelfBookIds([]);
    showToast('已恢复所有移出书架的图书', 'success');
  };

  const handleOpenVoicePracticeForBook = async (
    book: EnhancedBookShelfItem
  ) => {
    const { cardId, chapterTitle } = resolveBookTargetCard(book);
    const matchedChapter =
      book.chapters.find((ch) => ch.cards.some((c) => c.id === cardId)) ??
      book.chapters[0];
    setVoiceMode('doc_quiz');
    if (cardId) selectKnowledge(cardId);
    await selectDialogueBookTarget(
      {
        bookId: book.id,
        bookTitle: book.title,
        chapterId: matchedChapter?.chapterId ?? null,
        chapterTitle: chapterTitle || matchedChapter?.chapterTitle || null,
        cardId: cardId || null,
      },
      'section_only'
    );
    router.navigate({ pathname: '/(tabs)', params: { channel: 'voice', fresh: String(Date.now()) } } as Href);
  };

  const handleOpenVoicePracticeForCard = async (item: KnowledgeItem) => {
    const target = await prepareSpokenReading(item.id);
    if (target) router.navigate(target as Href);
  };

  const handleCopyFavoriteReply = async (text: string) => {
    const ok = await copyTextToClipboard(text);
    showToast(ok ? '已复制到剪贴板' : '当前环境不支持自动复制，请长按文本复制', ok ? 'success' : 'info');
  };

  // --- 本地导入流程（严格保留 bytes/fileName/mimeType 绝不压平纯文本） ---
  const resetImportModal = () => {
    setImportSourceMode('file');
    setPickedLocalFile(null);
    setImportTitle('');
    setImportAuthor('');
    setImportDim('empathy');
    setManualColor(null);
    setImportRawText('');
    setPickerNotice(null);
    setLocalOnly(true);
    setLocalOnlyLockedByRisk(false);
    setImportPreview(null);
    setSkipDuplicates(true);
    setImportedSuccess(null);
  };

  const handleOpenImportModal = () => {
    setImportedSuccess(null);
    setImportOpen(true);
  };

  const handleCloseImportModal = () => {
    if (pickingFile || previewing || committing) return;
    setImportOpen(false);
    resetImportModal();
    setRefineError('');
  };

  const runPreviewForLocalFile = async (
    file: PickedLocalFilePayload,
    options?: {
      bookTitle?: string;
      bookAuthor?: string;
      bookCoverColor?: string;
      dimension?: Dimension;
    }
  ) => {
    setLocalOnly(true);
    setRefineError('');
    setPreviewing(true);
    setPickerNotice(null);
    try {
      // 关键修复：直接传 bytes + fileName + mimeType，不传压平的 rawText，完整保留 parsedChapters 与同名章节！
      const preview = await previewDocumentImport({
        bytes: file.bytes,
        fileName: file.fileName,
        mimeType: file.mimeType,
        title: options?.bookTitle?.trim() || undefined,
        bookTitle: options?.bookTitle?.trim() || undefined,
        bookAuthor: options?.bookAuthor?.trim() || undefined,
        bookCoverColor: options?.bookCoverColor || importCoverColor,
        dimension: options?.dimension ?? importDim,
        localOnly: true,
      });

      const risky =
        preview.requiresLocalReview === true ||
        preview.forcedLocalOnly === true ||
        preview.warnings.some(isRiskyWarning);

      setLocalOnlyLockedByRisk(risky);

      if (!options?.bookTitle && preview.bookTitle) {
        setImportTitle(preview.bookTitle);
      }
      if (
        !options?.bookAuthor &&
        preview.bookAuthor &&
        preview.bookAuthor !== '我的导入'
      ) {
        setImportAuthor(preview.bookAuthor);
      }

      if (preview.cards.length === 0) {
        setImportPreview(null);
        setPickerNotice(
          preview.warnings[0] ||
            '未能从该文件中提取到可阅读正文（可能是扫描版 PDF 或加密 EPUB），请核对文件后重试。'
        );
        return;
      }

      setImportPreview(preview);
      setSkipDuplicates(Boolean(matchingEdition(preview.cards, allUserBooks, hiddenBookIdSet)));
    } catch {
      setPickerNotice('暂时无法解析，请检查文件格式或改用粘贴正文。');
    } finally {
      setPreviewing(false);
    }
  };

  const handlePickLocalFile = async () => {
    if (pickingFile || previewing || committing) return;
    setPickingFile(true);
    setPickerNotice(null);
    setImportedSuccess(null);
    try {
      const picked = await pickDocument();
      if (picked.status === 'cancelled') {
        return;
      }
      if (
        picked.status === 'unsupported_format' ||
        picked.status === 'unavailable'
      ) {
        setPickerNotice(picked.message);
        showToast(picked.message, 'warning');
        return;
      }

      const payload: PickedLocalFilePayload = {
        bytes: picked.bytes,
        fileName: picked.fileName,
        mimeType: picked.mimeType,
      };
      setImportSourceMode('file');
      setPickedLocalFile(payload);
      setLocalOnly(true);
      setLocalOnlyLockedByRisk(false);
      setImportPreview(null);

      await runPreviewForLocalFile(payload, {
        bookTitle: importTitle,
        bookAuthor: importAuthor,
        bookCoverColor: importCoverColor,
        dimension: importDim,
      });
    } catch {
      // Store already shows error toast
    } finally {
      setPickingFile(false);
    }
  };

  const handleGeneratePreview = async () => {
    if (pickingFile || previewing || committing) return;
    setLocalOnly(true);
    setRefineError('');
    if (importSourceMode === 'file' && !pickedLocalFile) {
      await handlePickLocalFile();
      return;
    }
    if (importSourceMode === 'file' && pickedLocalFile) {
      await runPreviewForLocalFile(pickedLocalFile, {
        bookTitle: importTitle,
        bookAuthor: importAuthor,
        bookCoverColor: importCoverColor,
        dimension: importDim,
      });
      return;
    }

    const content = importRawText.trim();
    if (!content) {
      showToast('请先选择本地电子书文件，或粘贴读书笔记正文', 'warning');
      return;
    }

    setPreviewing(true);
    try {
      const cleanTitle = importTitle.trim() || undefined;
      const cleanAuthor = importAuthor.trim() || undefined;
      const preview = await previewDocumentImport({
        title: cleanTitle,
        bookTitle: cleanTitle,
        bookAuthor: cleanAuthor,
        bookCoverColor: importCoverColor,
        rawText: content,
        dimension: importDim,
        localOnly: true,
      });
      if (!preview.cards.length) {
        showToast('没有识别到可读段落，请检查粘贴的正文。', 'warning');
        return;
      }
      const risky =
        preview.requiresLocalReview === true ||
        preview.forcedLocalOnly === true ||
        preview.warnings.some(isRiskyWarning);
      setLocalOnlyLockedByRisk(risky);
      setImportPreview(preview);
      setSkipDuplicates(Boolean(matchingEdition(preview.cards, allUserBooks, hiddenBookIdSet)));
    } catch {
      // The store displays the parser error, keep the text editable.
    } finally {
      setPreviewing(false);
    }
  };

  const handleCommitImport = async () => {
    if (!importPreview || committing || importJob.current || !willImportCount) return;
    const effectiveLocal =
      localOnlyLockedByRisk ||
      importPreview.forcedLocalOnly === true ||
      importPreview.requiresLocalReview === true
        ? true
        : localOnly;

    if (!effectiveLocal && (!canRefine || !activeText)) {
      reopenAfterSettings.current = true;
      setImportOpen(false);
      router.push('/settings?section=text' as Href);
      return;
    }
    const job = new AbortController();
    importJob.current = job;
    setCompletedSections(0);
    setRefineError('');
    setCommitting(true);
    try {
      const res = await commitDocumentImport({
        cards: importPreview.cards,
        sourceGroupId: importPreview.sourceGroupId,
        bookId: importPreview.bookId,
        bookTitle: importPreview.bookTitle,
        bookAuthor: importPreview.bookAuthor,
        bookCoverColor: importPreview.bookCoverColor || importCoverColor,
        bookCoverUri: importPreview.bookCoverUri ?? undefined,
        skipDuplicates,
        localOnly: true,
        onlineRefinement: !effectiveLocal && activeText ? {
          endpointId: activeText.id,
          baseUrl: activeText.baseUrl,
          model: activeText.model,
          sectionHashes: importHashes,
          signal: job.signal,
          onProgress: setCompletedSections,
        } : undefined,
      });
      const targetBookId = res.bookId || importPreview.bookId;
      if (targetBookId && hiddenBookIds.includes(targetBookId)) {
        const nextHidden = hiddenBookIds.filter((id) => id !== targetBookId);
        setHiddenBookIds(nextHidden);
        persistHiddenShelfBookIds(nextHidden);
      }
      if (res.createdItems.length > 0 && targetBookId) {
        const resolvedColor = importPreview.bookCoverColor || importCoverColor;
        const topicMeta = LIBRARY_TOPICS.find((t) => t.key === importDim);
        const successPayload: ImportedBookSuccessInfo = {
          bookId: targetBookId,
          bookTitle: importPreview.bookTitle,
          bookAuthor: importPreview.bookAuthor,
          bookCoverColor: resolvedColor,
          bookCoverAccent: resolveCoverAccentForColor(resolvedColor),
          bookCoverUri: importPreview.bookCoverUri ?? null,
          categoryLabel: topicMeta?.label ?? DIMENSION_META[importDim].label,
          totalRealChapters: importPreview.totalRealChapters,
          createdCount: res.createdItems.length,
          skippedCount: res.skippedCount,
          localOnly: effectiveLocal,
        };
        resetImportModal();
        setImportedSuccess(successPayload);
        setMainTab('shelf');
      } else {
        resetImportModal();
        setImportOpen(false);
      }
    } catch {
      if (!effectiveLocal) {
        setLocalOnly(true);
        setRefineError(job.signal.aborted
          ? '已停止发送。可直接保存到本机，重新精炼会从头开始。'
          : '精炼未完成。可先保存到本机，稍后在阅读时按章精炼。');
      } else {
        setRefineError('保存未完成，请检查设备剩余空间后重试。');
      }
    } finally {
      importJob.current = null;
      setCommitting(false);
    }
  };

  const previewChapterGroups = useMemo(() => {
    if (!importPreview) return [];
    return groupPreviewCardsByRealChapter(importPreview.cards);
  }, [importPreview]);

  const matchedEdition = useMemo(
    () => matchingEdition(importPreview?.cards ?? [], allUserBooks, hiddenBookIdSet),
    [importPreview, allUserBooks, hiddenBookIdSet]
  );
  const uniqueSections = useMemo(
    () => selectImportSections(importPreview?.cards ?? [], true), [importPreview]
  );
  const duplicateCount = (importPreview?.cards.length ?? 0) - uniqueSections.length;
  const retained = useMemo(() => new Set(uniqueSections), [uniqueSections]);
  const importHashes = useMemo(
    () => (skipDuplicates ? uniqueSections : importPreview?.cards ?? []).map(card => card.contentHash),
    [importPreview, uniqueSections, skipDuplicates]
  );
  const willImportCount = importHashes.length;
  const importingOnline = committing && !localOnly;
  const previewWarnings = importPreview?.warnings ?? [];
  const previewHasAnyRiskOrWarning = Boolean(
    previewWarnings.length > 0 ||
      importPreview?.requiresLocalReview ||
      importPreview?.forcedLocalOnly ||
      localOnlyLockedByRisk
  );

  const isCompletelyEmptyShelf = allUserBooks.length === 0;

  // ---------------------------------------------------------------------------
  // 渲染 3 个主分段视图
  // ---------------------------------------------------------------------------

  const renderShelfTab = () => {
    const heroTarget = activeHeroBook
      ? resolveBookTargetCard(activeHeroBook)
      : null;

    const start = (
      <ShelfStart
        empty={isCompletelyEmptyShelf}
        onImport={handleOpenImportModal}
        onStore={() => router.navigate('/(tabs)/store' as Href)}
      />
    );
    if (isCompletelyEmptyShelf && !shelfSearch.trim()) return start;
    return (
      <View style={styles.sectionStack}>
        {/* 3B1 正在精读主卡（左 3D 书封 + 右标题/进度条/继续阅读 & 开口练双钮，与下方搁板零重复） */}
        {activeHeroBook && heroTarget ? (
          <View
            {...(Platform.OS === 'web'
              ? ({ dataSet: { dawn3b1Book: '1', cardLift: '1' } } as Record<string, unknown>)
              : {})}
            style={styles.heroReadingCard}
          >
            {Platform.OS === 'web' ? (
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    backgroundImage: `radial-gradient(circle at 14% 20%, ${hexToRgba(activeHeroBook.coverColor, 0.13)}, transparent 66%)`,
                  } as unknown as ViewStyle,
                ]}
              />
            ) : null}
            {Platform.OS === 'web' && !reduceMotion ? (
              <View
                pointerEvents="none"
                {...({ dataSet: { dawn3b1Sheen: '1' } } as Record<string, unknown>)}
                style={styles.heroSheenOverlay}
              />
            ) : null}

            <View style={styles.heroReadingRow}>
              <Pressable
                onPress={() =>
                  openBookAtCard(activeHeroBook.id, heroTarget.cardId)
                }
                onLongPress={() => setActionMenuBook(activeHeroBook)}
                delayLongPress={320}
                accessibilityRole="button"
                accessibilityLabel={`继续阅读《${activeHeroBook.title}》`}
                style={({ pressed }) => [
                  styles.heroCoverWrap,
                  pressed && styles.tactilePressed,
                ]}
              >
                <Study3DBookCover
                  width={isWide ? 126 : isCompact ? 72 : 91}
                  height={isWide ? 178 : isCompact ? 101 : 128}
                  coverUri={activeHeroBook.coverUri}
                  coverColor={activeHeroBook.coverColor}
                  coverAccent={activeHeroBook.coverAccent}
                  guide={activeHeroBook.source === 'builtin'}
                  title={activeHeroBook.title}
                  progressPercent={activeHeroBook.readProgressPercent}
                  angled
                  showRibbon
                  localOnlyBadge={
                    getShelfBookOriginMeta(activeHeroBook).kind !== 'booksource' &&
                    getShelfBookOriginMeta(activeHeroBook).kind !== 'builtin' &&
                    activeHeroBook.privacyScope !== 'public'
                  }
                />
              </Pressable>

              <View style={styles.heroCopyCol}>
                <View style={styles.heroTopMetaRow}>
                  <View style={styles.heroLiveKicker}>
                    <View
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { dawn3b1Dot: '1' } } as Record<string, unknown>)
                        : {})}
                      style={styles.heroBreathDot}
                    />
                    <Text style={styles.heroLiveKickerText}>
                      {readingProgressByBook[activeHeroBook.id] ? '最近阅读' : '从这里开始'}
                    </Text>
                  </View>
                  <Text style={styles.heroPctText}>
                    {activeHeroBook.readProgressPercent > 0
                      ? `已读 ${activeHeroBook.readProgressPercent}%`
                      : '刚入架'}
                  </Text>
                </View>

                <Text
                  {...DAWN_SERIF_WEB_ATTR}
                  style={styles.heroBookTitle}
                  numberOfLines={1}
                >
                  《{activeHeroBook.title}》
                </Text>

                <Text style={styles.heroChapterText} numberOfLines={1}>
                  {heroTarget.chapterTitle.trim().replace(/[《》]/g, '') ===
                  activeHeroBook.title.trim().replace(/[《》]/g, '')
                    ? `${activeHeroBook.author ? `${activeHeroBook.author} · ` : ''}共 ${activeHeroBook.chapters.length} 章`
                    : heroTarget.chapterTitle}
                </Text>

                <View style={styles.heroProgressTrack}>
                  <View
                    style={[
                      styles.progressFillGreen,
                      {
                        width: `${
                          activeHeroBook.readProgressPercent > 0
                            ? Math.max(
                                6,
                                Math.min(100, activeHeroBook.readProgressPercent)
                              )
                            : 0
                        }%`,
                      },
                    ]}
                  />
                </View>

                <View style={styles.heroActionsRow}>
                  <Pressable
                    onPress={() =>
                      openBookAtCard(activeHeroBook.id, heroTarget.cardId)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`继续阅读《${activeHeroBook.title}》`}
                    style={({ pressed }) => [
                      styles.heroReadBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={[styles.heroReadBtnText, WEB_NOWRAP_STYLE]}>
                      {readingProgressByBook[activeHeroBook.id] ? '继续阅读' : '开始阅读'}
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() =>
                      void handleOpenVoicePracticeForBook(activeHeroBook)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`用《${activeHeroBook.title}》开口练`}
                    style={({ pressed }) => [
                      styles.heroSpeakBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <MicIcon size={10} color="#FFFFFF" />
                    <Text style={[styles.heroSpeakBtnText, WEB_NOWRAP_STYLE]}>
                      开口练
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        ) : null}

        {/* 空书架时隐藏排序条；有书时展示「最近 / 进度 / 书名」+「去书城 ›」轻条 */}
        {!isCompletelyEmptyShelf ? (
          <View style={styles.shelfToolbarRow}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sortPillRow}
              style={styles.sortScrollFlex}
            >
              {SHELF_SORT_OPTIONS.map((opt) => {
                const active = shelfSort === opt.key;
                return (
                  <Pressable
                    key={opt.key}
                    onPress={() => setShelfSort(opt.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`按${opt.label}排序`}
                    style={({ pressed }) => [
                      styles.sortPill,
                      active && styles.sortPillActive,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.sortPillText,
                        active && styles.sortPillTextActive,
                        WEB_NOWRAP_STYLE,
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              onPress={() => router.navigate('/(tabs)/store' as Href)}
              accessibilityRole="button"
              accessibilityLabel="去书城挑书"
              style={({ pressed }) => [
                styles.goStoreCompactBtn,
                pressed && styles.tactilePressed,
              ]}
            >
              <Text style={[styles.goStoreCompactText, WEB_NOWRAP_STYLE]}>
                去书城
              </Text>
              <ChevronIcon size={10.5} color={activePalette.pine} />
            </Pressable>
          </View>
        ) : null}

        {!isCompletelyEmptyShelf && shelfManageMode ? (
          <View style={styles.manageBanner}>
            <View style={styles.manageBannerLeft}>
              {userBooks.length > 0 ? (
                <Pressable
                  onPress={handleToggleSelectAllBooks}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: allVisibleBooksSelected }}
                  accessibilityLabel={allVisibleBooksSelected ? '取消全选' : '全选当前书架图书'}
                  style={({ pressed }) => [
                    styles.manageSelectAllBtn,
                    allVisibleBooksSelected && styles.manageSelectAllBtnActive,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <View
                    style={[
                      styles.manageMiniCheck,
                      allVisibleBooksSelected && styles.manageMiniCheckActive,
                    ]}
                  >
                    {allVisibleBooksSelected ? (
                      <CheckIcon size={10} color="#FFFFFF" />
                    ) : null}
                  </View>
                  <Text
                    style={[
                      styles.manageSelectAllText,
                      allVisibleBooksSelected && styles.manageSelectAllTextActive,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    {allVisibleBooksSelected ? '取消全选' : '全选'}
                  </Text>
                </Pressable>
              ) : null}
              <Text style={styles.manageBannerText}>
                {selectedManageBooks.length > 0
                  ? `已选 ${selectedManageBooks.length} / ${userBooks.length} 本`
                  : '点书封多选批量操作，长按单本管理'}
              </Text>
            </View>

            <View style={styles.manageBannerActions}>
              {selectedManageBooks.length === 1 ? (
                <Pressable
                  onPress={() => setActionMenuBook(selectedManageBooks[0]!)}
                  accessibilityRole="button"
                  accessibilityLabel={`打开《${selectedManageBooks[0]!.title}》单本管理`}
                  style={({ pressed }) => [
                    styles.manageSecondaryActionBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text style={[styles.manageSecondaryActionText, WEB_NOWRAP_STYLE]}>
                    单本管理
                  </Text>
                </Pressable>
              ) : null}

              {selectedManageBooks.length > 0 ? (
                <>
                  <Pressable
                    onPress={handleBatchHideSelectedBooks}
                    accessibilityRole="button"
                    accessibilityLabel={`批量隐藏选中的 ${selectedManageBooks.length} 本书`}
                    style={({ pressed }) => [
                      styles.manageSecondaryActionBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={[styles.manageSecondaryActionText, WEB_NOWRAP_STYLE]}>
                      隐藏 ({selectedManageBooks.length})
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setBatchDeleteNotes(true);
                      setBatchDeleteOpen(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`批量彻底删除选中的 ${selectedManageBooks.length} 本书`}
                    style={({ pressed }) => [
                      styles.manageDangerActionBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={[styles.manageDangerActionText, WEB_NOWRAP_STYLE]}>
                      删除 ({selectedManageBooks.length})
                    </Text>
                  </Pressable>
                </>
              ) : null}

              {hiddenUserBooksCount > 0 ? (
                <Pressable
                  onPress={handleRestoreHiddenBooks}
                  accessibilityRole="button"
                  accessibilityLabel={`恢复已移出的 ${hiddenUserBooksCount} 本图书`}
                  style={({ pressed }) => [
                    styles.restoreHiddenBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text style={[styles.restoreHiddenText, WEB_NOWRAP_STYLE]}>
                    恢复({hiddenUserBooksCount})
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {userBooks.length > 6 || shelfSearch.length > 0 ? (
          <View style={styles.searchBox}>
            <SearchIcon size={14} color={activePalette.subtle} />
            <TextInput
              value={shelfSearch}
              onChangeText={setShelfSearch}
              placeholder="在书房中搜索书名或作者…"
              placeholderTextColor={activePalette.subtle}
              style={styles.searchInput}
            />
            {shelfSearch.length > 0 ? (
              <Pressable
                onPress={() => setShelfSearch('')}
                style={styles.clearBtn}
              >
                <Text style={styles.clearBtnText}>清空</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {userBooks.length === 0 ? (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconBox}>
              <BookIcon size={24} color={activePalette.pine} />
            </View>
            <Text {...DAWN_SERIF_WEB_ATTR} style={styles.emptyTitle}>
              {shelfSearch.trim()
                ? '书房中未找到匹配图书'
                : hiddenUserBooksCount > 0
                  ? '当前书架图书已移出'
                  : '你的私人书房还没有放书'}
            </Text>
            <Text style={styles.emptySub}>
              {shelfSearch.trim()
                ? '清空搜索词即可查看书架中的全部藏书。'
                : hiddenUserBooksCount > 0
                  ? `已移出 ${hiddenUserBooksCount} 本藏书，可随时恢复显示，或前往书城添加新书。`
                  : '去书城挑一本喜欢的书随时阅读与对话，也可以直接导入本机 EPUB / PDF / DOCX / Markdown / TXT。'}
            </Text>
            <View style={styles.emptyActionsRow}>
              {shelfSearch.trim() ? (
                <GhostButton
                  label="清空搜索"
                  onPress={() => setShelfSearch('')}
                />
              ) : hiddenUserBooksCount > 0 ? (
                <>
                  <PrimaryButton
                    label={`恢复全部图书 (${hiddenUserBooksCount})`}
                    fullWidth={false}
                    style={styles.emptyBtnPad}
                    onPress={handleRestoreHiddenBooks}
                  />
                  <SecondaryButton
                    label="去书城挑书"
                    fullWidth={false}
                    style={styles.emptyBtnPad}
                    onPress={() => router.navigate('/(tabs)/store' as Href)}
                  />
                </>
              ) : (
                <>
                  <PrimaryButton
                    label="去书城挑书"
                    fullWidth={false}
                    style={styles.emptyBtnPad}
                    onPress={() => router.navigate('/(tabs)/store' as Href)}
                  />
                  <SecondaryButton
                    label="导入本地图书"
                    fullWidth={false}
                    style={styles.emptyBtnPad}
                    onPress={handleOpenImportModal}
                  />
                </>
              )}
            </View>
          </View>
        ) : shelfLedgeBooks.length === 0 ? (
          start
        ) : (
          <View style={styles.shelfLedgeStack}>
            {shelfBookRows.map((row, rowIdx) => (
              <View key={`shelf-row-${rowIdx}`} style={styles.shelfLedgeGroup}>
                {/* 3D 精装立体书立于柔纸细檐搁板之上 */}
                <View style={styles.shelfLedgeBooksRow}>
                  {row.map((book, colIdx) => {
                    const { cardId: targetCardId } = resolveBookTargetCard(book);
                    const originMeta = getShelfBookOriginMeta(book);
                    const showPrivacyLock =
                      originMeta.kind !== 'booksource' &&
                      originMeta.kind !== 'builtin' &&
                      book.privacyScope !== 'public';
                    const itemIndex = rowIdx * shelfColumns + colIdx;
                    const webCardAttrs =
                      Platform.OS === 'web'
                        ? ({
                            dataSet: {
                              dawn3b1Book: '1',
                              ...(shelfManageMode && !reduceMotion
                                ? { dawn3b1Wiggle: '1' }
                                : !reduceMotion
                                  ? { dawn3b1Stagger: '1' }
                                  : {}),
                            },
                          } as Record<string, unknown>)
                        : {};

                    const isSelectedForManage =
                      shelfManageMode && selectedManageBookIdSet.has(book.id);

                    return (
                      <Pressable
                        key={book.id}
                        {...webCardAttrs}
                        onPress={() => {
                          if (shelfManageMode) {
                            toggleManageBookSelection(book.id);
                          } else {
                            openBookAtCard(book.id, targetCardId);
                          }
                        }}
                        onLongPress={() => setActionMenuBook(book)}
                        delayLongPress={320}
                        accessibilityRole={shelfManageMode ? 'checkbox' : 'button'}
                        accessibilityState={
                          shelfManageMode ? { checked: isSelectedForManage } : undefined
                        }
                        accessibilityLabel={
                          shelfManageMode
                            ? `${isSelectedForManage ? '取消选择' : '选择'}《${book.title}》（${originMeta.label}），长按打开单本管理`
                            : `打开《${book.title}》（${originMeta.label}），阅读进度 ${book.readProgressPercent}%，长按可管理`
                        }
                        style={({ pressed }) => [
                          styles.shelfLedgeBookCell,
                          Platform.OS === 'web' &&
                          !shelfManageMode &&
                          !reduceMotion
                            ? ({
                                animationDelay: `${Math.min(itemIndex, 8) * 38}ms`,
                              } as unknown as ViewStyle)
                            : null,
                          Platform.OS === 'web' &&
                          shelfManageMode &&
                          !reduceMotion
                            ? ({
                                animationDelay: `${(colIdx % 3) * 80}ms`,
                              } as unknown as ViewStyle)
                            : null,
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <Study3DBookCover
                          width={68}
                          height={92}
                          coverUri={book.coverUri}
                          coverColor={book.coverColor}
                          coverAccent={book.coverAccent}
                          guide={book.source === 'builtin'}
                          title={book.title}
                          progressPercent={book.readProgressPercent}
                          angled
                          showRibbon
                          showSeatShadow
                          manageBadge={shelfManageMode}
                          selected={isSelectedForManage}
                          localOnlyBadge={!shelfManageMode && showPrivacyLock}
                        />
                      </Pressable>
                    );
                  })}

                  {row.length < shelfColumns
                    ? Array.from({ length: shelfColumns - row.length }).map(
                        (_, emptyIdx) => (
                          <View
                            key={`shelf-filler-${rowIdx}-${emptyIdx}`}
                            style={styles.shelfLedgeBookCell}
                          />
                        )
                      )
                    : null}
                </View>

                {/* 3B1 柔纸细檐搁板（强化 6px 渐隐立体投影） */}
                <View
                  pointerEvents="none"
                  style={[
                    styles.paperLedgeBar,
                    Platform.OS === 'web'
                      ? ({
                          backgroundImage:
                            'linear-gradient(180deg, rgba(235,227,214,0.96) 0%, rgba(212,200,180,0.68) 56%, rgba(232,224,210,0.16) 100%)',
                          boxShadow:
                            '0 6px 14px rgba(72,58,42,0.16), inset 0 1px 0 rgba(255,255,255,0.85)',
                        } as unknown as ViewStyle)
                      : null,
                  ]}
                />

                {/* 搁板下方对齐书名 + 来源微胶囊 + 阅读百分比 */}
                <View style={styles.shelfLedgeLabelsRow}>
                  {row.map((book) => {
                    const originMeta = getShelfBookOriginMeta(book);
                    const isComic = isComicBook(book);
                    const shortOrigin = isComic
                      ? '漫画'
                      : originMeta.kind === 'booksource'
                        ? '原书'
                        : originMeta.kind === 'builtin'
                          ? '精读'
                          : '笔记';
                    return (
                      <View
                        key={`label-${book.id}`}
                        style={styles.shelfLedgeLabelCell}
                      >
                        <Text
                          {...DAWN_SERIF_WEB_ATTR}
                          style={styles.coverTileTitle}
                          numberOfLines={1}
                        >
                          {book.title}
                        </Text>
                        <View style={styles.shelfLabelMetaRow}>
                          <View
                            style={[
                              styles.coverTileOriginPill,
                              originMeta.kind === 'booksource'
                                ? styles.coverTileOriginPillBookSource
                                : originMeta.kind === 'builtin'
                                  ? styles.coverTileOriginPillBuiltin
                                  : styles.coverTileOriginPillPersonal,
                            ]}
                          >
                            <Text
                              style={[
                                styles.coverTileOriginText,
                                originMeta.kind === 'booksource'
                                  ? styles.coverTileOriginTextBookSource
                                  : originMeta.kind === 'builtin'
                                    ? styles.coverTileOriginTextBuiltin
                                    : styles.coverTileOriginTextPersonal,
                              ]}
                              numberOfLines={1}
                            >
                              {shortOrigin}
                            </Text>
                          </View>
                          <Text style={styles.coverTileMeta} numberOfLines={1}>
                            {book.readProgressPercent > 0
                              ? `${book.readProgressPercent}%`
                              : '未开始'}
                          </Text>
                        </View>
                      </View>
                    );
                  })}

                  {row.length < shelfColumns
                    ? Array.from({ length: shelfColumns - row.length }).map(
                        (_, emptyIdx) => (
                          <View
                            key={`label-filler-${rowIdx}-${emptyIdx}`}
                            style={styles.shelfLedgeLabelCell}
                          />
                        )
                      )
                    : null}
                </View>
              </View>
            ))}
          </View>
        )}
      </View>
    );
  };

  const renderNotesTab = () => (
    <View style={styles.sectionStack}>
      <View style={styles.notesSummaryRow}>
        {([
          ['notes', '划线笔记', readingNotes.length],
          ['bookmarks', '章节书签', resolvedBookmarks.length],
          ['saved', 'AI 收藏', favoriteReplies.length],
          ['review', '复习计划', reviewCount],
        ] as const).map(([key, title, count]) => {
          const selected = noteView === key;
          return <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected }}
            accessibilityLabel={title + '，' + count + ' 项'}
            accessibilityHint={selected ? '再点一次查看全部' : '仅查看这一类'}
            onPress={() => setNoteView(selected ? 'all' : key)}
            style={({ pressed }) => [styles.notesSummaryPill, selected && styles.notesSelected, pressed && styles.pressed]}>
            <Text style={[styles.notesSummaryValue, key === 'review' && styles.notesSummaryWarm,
              selected && styles.notesOn]}>{count}</Text>
            <Text style={[styles.notesSummaryLabel, selected && styles.notesOn]}>{title}</Text>
          </Pressable>;
        })}
      </View>
      {noteView !== 'all' ? (
        <Pressable accessibilityRole="button" accessibilityLabel="查看全部记录" onPress={() => setNoteView('all')} hitSlop={6}
          style={styles.clearNoteView}><Text style={styles.clearNoteText}>查看全部记录</Text></Pressable>
      ) : null}

      {(noteView === 'review' || (noteView === 'all' && reviewCount > 0)) && (
        <ReviewSchedule due={reviewPlan.due} upcoming={reviewPlan.upcoming} today={todayDate}
          onOpen={item => router.push({ pathname: '/knowledge/[id]', params: { id: item.id } } as Href)}
          onQuiz={item => {
            selectKnowledge(item.id);
            router.push({ pathname: '/quiz', params: { kbId: item.id } } as Href);
          }}
          onSpeak={item => void handleOpenVoicePracticeForCard(item)} />
      )}

      {(noteView === 'notes' || (noteView === 'all' && (readingNotes.length > 0 || !noteCount))) && (
        <View style={styles.subSectionBlock}>
          <View style={styles.subSectionHead}>
            <Text style={styles.subSectionTitle}>划线笔记</Text>
            <Text style={styles.subSectionMeta}>
              原文与想法
            </Text>
          </View>

          {readingNotes.length === 0 ? (
            <PaperCard style={styles.compactEmptyCard}>
              <Text style={styles.compactEmptyText}>
                在书里选一段话，记下你的想法。点这里的笔记，就能回到原文。
              </Text>
            </PaperCard>
          ) : (
            <View style={styles.cardsStack}>
              {readingNotes.map((note) => (
                <PaperCard key={note.id} style={styles.noteCard}>
                  <View style={styles.noteHeaderRow}>
                    <Text style={styles.noteBookMeta} numberOfLines={1}>
                      《{note.bookTitle}》 · {note.chapterTitle}
                    </Text>
                    <Text style={styles.noteTime}>
                      {formatShortDate(note.createdAt)}
                    </Text>
                  </View>

                  <View style={styles.passageQuoteBox}>
                    <Text style={styles.passageQuoteText} numberOfLines={4}>
                      “{note.passage}”
                    </Text>
                  </View>

                  {note.note.trim().length > 0 ? (
                    <Text style={styles.noteBodyText}>{note.note}</Text>
                  ) : null}

                  <View style={styles.noteActionsRow}>
                    <Pressable
                      onPress={() => openBookAtCard(note.bookId, note.cardId)}
                      accessibilityRole="button"
                      accessibilityLabel={`跳回《${note.bookTitle}》${note.chapterTitle}`}
                      style={({ pressed }) => [
                        styles.noteJumpBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.noteJumpBtnText}>跳回原章节 ›</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setEditingNote(note)}
                      accessibilityRole="button"
                      accessibilityLabel="编辑这条划线笔记"
                      style={({ pressed }) => [
                        styles.noteDeleteBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.noteEditText}>编辑笔记</Text>
                    </Pressable>
                  </View>
                </PaperCard>
              ))}
            </View>
          )}
        </View>

      )}
      {(noteView === 'bookmarks' || (noteView === 'all' && resolvedBookmarks.length > 0)) && (
        <View style={styles.subSectionBlock}>
          <View style={styles.subSectionHead}>
            <Text style={styles.subSectionTitle}>章节书签</Text>
            <Text style={styles.subSectionMeta}>
              已收藏 {resolvedBookmarks.length} 处
            </Text>
          </View>

          {resolvedBookmarks.length === 0 ? (
            <PaperCard style={styles.compactEmptyCard}>
              <Text style={styles.compactEmptyText}>
                暂无章节书签，阅读时点击右上角书签图标即可标记重点小节。
              </Text>
            </PaperCard>
          ) : (
            <PaperCard padded={false} style={styles.listPaper}>
              {resolvedBookmarks.map((bm, idx) => (
                <View
                  key={bm.key}
                  style={[styles.listRow, idx > 0 && styles.listRowBorder]}
                >
                  <Pressable
                    onPress={() => openBookAtCard(bm.bookId, bm.cardId)}
                    accessibilityRole="button"
                    accessibilityLabel={`打开书签：《${bm.bookTitle}》${bm.sectionTitle}`}
                    style={({ pressed }) => [
                      styles.listRowMain,
                      pressed && styles.pressed,
                    ]}
                  >
                    <BookmarkIcon size={15} filled color={activePalette.warm} />
                    <View style={styles.listRowCopy}>
                      <Text style={styles.listRowTitle} numberOfLines={1}>
                        {bm.sectionTitle}
                      </Text>
                      <Text style={styles.listRowSub} numberOfLines={1}>
                        《{bm.bookTitle}》 · {bm.chapterTitle}
                      </Text>
                    </View>
                    <ChevronIcon size={15} color={activePalette.muted} />
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      void toggleBookCardBookmark(bm.bookId, bm.cardId)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`取消《${bm.bookTitle}》书签`}
                    style={styles.inlineRemoveBtn}
                  >
                    <Text style={styles.inlineRemoveText}>移除</Text>
                  </Pressable>
                </View>
              ))}
            </PaperCard>
          )}
        </View>

      )}
      {(noteView === 'saved' || (noteView === 'all' && favoriteReplies.length > 0)) ? (
        <View style={styles.subSectionBlock}>
          <View style={styles.subSectionHead}>
            <Text style={styles.subSectionTitle}>AI 收藏</Text>
            <Text style={styles.subSectionMeta}>
              喜欢的回复和示范
            </Text>
          </View>

          <View style={styles.cardsStack}>
            {!favoriteReplies.length && <PaperCard style={styles.compactEmptyCard}>
              <Text style={styles.compactEmptyText}>在对话或复盘中点收藏，就能把喜欢的表达留在这里。</Text>
            </PaperCard>}
            {favoriteReplies.map((fav) => (
              <PaperCard key={fav.id} style={styles.noteCard}>
                <View style={styles.noteHeaderRow}>
                  <View style={styles.favSourceRow}>
                    <Badge
                      label={
                        fav.source === 'voice'
                          ? '语音对话'
                          : fav.source === 'advisor'
                            ? '回复建议'
                            : '文字对练'
                      }
                      tone={fav.source === 'advisor' ? 'warm' : 'sage'}
                    />
                    <Text style={styles.noteBookMeta} numberOfLines={1}>
                      {fav.topicLabel}
                    </Text>
                  </View>
                  <Text style={styles.noteTime}>
                    {formatShortDate(fav.savedAt)}
                  </Text>
                </View>

                <Text style={styles.noteBodyText}>{fav.text}</Text>

                <View style={styles.noteActionsRow}>
                  <Pressable
                    onPress={() => void handleCopyFavoriteReply(fav.text)}
                    accessibilityRole="button"
                    accessibilityLabel="复制这条收藏回复"
                    style={({ pressed }) => [
                      styles.noteJumpBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <CopyIcon size={13} color={activePalette.pine} />
                    <Text style={styles.noteJumpBtnText}>复制表达</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => removeFavoriteReply(fav.id)}
                    accessibilityRole="button"
                    accessibilityLabel="移除这条收藏回复"
                    style={({ pressed }) => [
                      styles.noteDeleteBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.noteDeleteText}>移除</Text>
                  </Pressable>
                </View>
              </PaperCard>
            ))}
          </View>
        </View>
      ) : null}

    </View>
  );

  const renderGuidesTab = () => (
    <View style={styles.sectionStack}>
      {/* 子分段切换：读书问答 / 情景闯关 */}
      <View style={styles.guidesSubBar}>
        {(
          [
            ['quiz', '读书问答'],
            ['scenarios', `情景闯关 (${SCENARIOS.length})`],
          ] as const
        ).map(([key, label]) => {
          const active = guidesSubTab === key;
          return (
            <Pressable
              key={key}
              onPress={() => setGuidesSubTab(key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[
                styles.guidesSubPill,
                active && styles.guidesSubPillActive,
              ]}
            >
              <Text
                style={[
                  styles.guidesSubPillText,
                  active && styles.guidesSubPillTextActive,
                  WEB_NOWRAP_STYLE,
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {guidesSubTab === 'quiz' ? (
        <View style={styles.sectionStack}>
          {/* 今日快捷抽查卡片 */}
          {primaryGuideQuizCard ? (
            <PaperCard variant="warm" style={styles.quickQuizBanner}>
              <View style={styles.quickQuizBannerHead}>
                <View style={styles.quickQuizBannerCopy}>
                  <Text style={styles.quickQuizBannerKicker}>
                    今日话题 · 开口说说你的理解
                  </Text>
                  <Text style={styles.quickQuizBannerTitle} numberOfLines={2}>
                    {primaryGuideQuizCard.title}
                  </Text>
                </View>
                <Pressable
                  onPress={async () => {
                    if (shufflingStudy) return;
                    setShufflingStudy(true);
                    try {
                      await shuffleTodayStudyCard();
                    } finally {
                      setShufflingStudy(false);
                    }
                  }}
                  disabled={shufflingStudy}
                  accessibilityRole="button"
                  accessibilityLabel="换一道推荐抽查题"
                  style={({ pressed }) => [
                    styles.shuffleMiniBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <RefreshIcon size={13} color={activePalette.warm} />
                  <Text style={styles.shuffleMiniText}>
                    {shufflingStudy ? '切换中…' : '换一题'}
                  </Text>
                </Pressable>
              </View>
              <View style={styles.quickQuizBannerActions}>
                <PrimaryButton
                  label="语音问答"
                  icon={<MicIcon size={16} color="#FFFFFF" />}
                  fullWidth={false}
                  style={styles.bannerBtn}
                  onPress={() => void handleOpenVoicePracticeForCard(primaryGuideQuizCard)}
                />
                <SecondaryButton
                  label="文字自测"
                  fullWidth={false}
                  style={styles.bannerBtn}
                  onPress={() => {
                    selectKnowledge(primaryGuideQuizCard.id);
                    router.push({
                      pathname: '/quiz',
                      params: { kbId: primaryGuideQuizCard.id },
                    } as unknown as Href);
                  }}
                />
              </View>
            </PaperCard>
          ) : null}

          {quizCandidateCards.length > 0 ? (
            <PaperCard padded={false} style={styles.listPaper}>
              {quizCandidateCards.map((item, index) => {
                const firstQuizMeta =
                  getFirstQuizPreviewMeta(item.id, {
                    attemptIndex: 0,
                  }) ??
                  resolveFirstQuizQuestionMeta(item, { attemptIndex: 0 });
                return (
                  <Pressable
                    key={item.id}
                    onPress={() =>
                      router.push({
                        pathname: '/quiz',
                        params: { kbId: item.id },
                      } as unknown as Href)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`开始抽查：${item.title}`}
                    style={({ pressed }) => [
                      styles.guideEntryRow,
                      index > 0 && styles.listRowBorder,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.guideEntryNum}>
                      {String(index + 1).padStart(2, '0')}
                    </Text>
                    <View style={styles.guideEntryCopy}>
                      <View style={styles.guideEntryMeta}>
                        <Text style={styles.guideEntryDim}>
                          {item.bookTitle?.trim() || DIMENSION_META[item.dimension].label}
                        </Text>
                        <Badge
                          label={`${firstQuizMeta.typeLabel} · ${firstQuizMeta.tag}`}
                          tone={firstQuizMeta.type === 'choice' ? 'warm' : 'sage'}
                        />
                      </View>
                      <Text style={styles.guideEntryTitle}>
                        {item.title}
                      </Text>
                      <Text style={styles.guideEntrySub} numberOfLines={2}>
                        {item.summary || item.chapterTitle || '基于你的书中章节动态生成问答'}
                      </Text>
                    </View>
                    <ChevronIcon size={16} color={activePalette.muted} />
                  </Pressable>
                );
              })}
            </PaperCard>
          ) : (
            <View style={styles.emptyCard}>
              <View style={styles.emptyIconBox}>
                <BookIcon size={24} color={activePalette.pine} />
              </View>
              <Text {...DAWN_SERIF_WEB_ATTR} style={styles.emptyTitle}>
                还没有可用于出题的书籍
              </Text>
              <Text style={styles.emptySub}>
                导入本地电子书或到书城配置书源并下载图书后，这里会自动为你生成读书问答。
              </Text>
              <View style={styles.emptyActionsRow}>
                <PrimaryButton
                  label="导入本地图书"
                  fullWidth={false}
                  style={styles.emptyBtnPad}
                  onPress={handleOpenImportModal}
                />
                <SecondaryButton
                  label="去书城"
                  fullWidth={false}
                  style={styles.emptyBtnPad}
                  onPress={() => router.navigate('/(tabs)/store' as Href)}
                />
              </View>
            </View>
          )}
        </View>
      ) : (
        <PaperCard padded={false} style={styles.listPaper}>
          {SCENARIOS.map((sc, index) => {
            const prog = scenarioProgressMap.get(sc.id);
            const attempts = prog?.attempts ?? 0;
            const completed = prog?.completed ?? false;
            return (
              <Pressable
                key={sc.id}
                onPress={() => router.push(`/scenario/${sc.id}` as Href)}
                accessibilityRole="button"
                accessibilityLabel={`进入情景闯关：${sc.title}`}
                style={({ pressed }) => [
                  styles.guideEntryRow,
                  index > 0 && styles.listRowBorder,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.guideEntryNum}>
                  {String(index + 1).padStart(2, '0')}
                </Text>
                <View style={styles.guideEntryCopy}>
                  <View style={styles.guideEntryMeta}>
                    <Text style={styles.guideEntryDim}>
                      {DIMENSION_META[sc.dimension].label}
                    </Text>
                    <Text
                      style={[
                        styles.guideEntryDim,
                        completed && styles.completedText,
                      ]}
                    >
                      约 {sc.estimatedMinutes} 分钟 ·{' '}
                      {completed ? `通关 ${attempts} 次` : '未开始'}
                    </Text>
                  </View>
                  <Text style={styles.guideEntryTitle}>{sc.title}</Text>
                  <Text style={styles.guideEntrySub} numberOfLines={2}>
                    {sc.subtitle}
                  </Text>
                </View>
                <ChevronIcon size={16} color={activePalette.muted} />
              </Pressable>
            );
          })}
        </PaperCard>
      )}
    </View>
  );

  const heroAuraRgba = activeHeroBook
    ? hexToRgba(activeHeroBook.coverColor, 0.12)
    : 'rgba(25, 94, 71, 0.11)';
  const surfaceDepthScale = surfaceDepthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.955],
  });
  const surfaceDepthY = surfaceDepthAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 8],
  });
  const segItemWidth = segTrackWidth > 10 ? (segTrackWidth - 10) / 3 : 0;
  const segTranslateX = segIndexAnim.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [0, segItemWidth, segItemWidth * 2],
  });

  return (
    <View style={[styles.root, { backgroundColor: activePalette.canvas }]}>
      {/* 3B1 随在读书变幻的朝霞氛围光晕 / 暗夜琉璃氛围层 */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web'
            ? ({
                backgroundImage: isObsidianTheme
                  ? 'radial-gradient(ellipse 84% 42% at 50% 6%, rgba(76,224,168,0.14) 0%, transparent 66%), radial-gradient(ellipse 74% 46% at 12% 16%, rgba(90,152,255,0.10) 0%, transparent 68%)'
                  : `radial-gradient(ellipse 88% 44% at 50% 48%, rgba(255,176,120,0.11) 0%, transparent 68%), radial-gradient(ellipse 94% 50% at 10% 4%, ${heroAuraRgba} 0%, transparent 66%)`,
                transition: 'background-image 0.65s ease',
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
          safeEdges={isWide ? ['left', 'right'] : ['top', 'left', 'right']}
          style={styles.shellBg}
          contentContainerStyle={styles.shellContent}
        >
          {/* 3B1 页面顶部栏：「书架」+ 本数轻胶囊 + 管理 / + 导入 */}
          <View style={[styles.topBar, isWide && styles.topBarWide]}>
            <View style={styles.topBarTitleGroup}>
              <Text
                {...DAWN_SERIF_WEB_ATTR}
                style={[styles.pageTitle, isWide && styles.pageTitleWide]}
                accessibilityRole="header"
              >
                书架
              </Text>
              <View style={styles.bookCountPill}>
                <Text style={styles.bookCountPillText}>
                  {userBooks.length} 本
                </Text>
              </View>
            </View>

            <View style={styles.topBarActions}>
              {mainTab === 'shelf' &&
              (userBooks.length > 0 || hiddenUserBooksCount > 0) ? (
                <Pressable
                  onPress={() => {
                    setShelfManageMode((prev) => {
                      if (prev) setSelectedManageBookIds([]);
                      return !prev;
                    });
                  }}
                  hitSlop={resolveTouchHitSlop(36)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: shelfManageMode }}
                  accessibilityLabel={
                    shelfManageMode ? '完成书架管理' : '管理书架'
                  }
                  style={({ pressed }) => [
                    styles.headerManageBtn,
                    shelfManageMode && styles.headerManageBtnActive,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.headerManageText,
                      shelfManageMode && styles.headerManageTextActive,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    {shelfManageMode ? '完成' : '管理'}
                  </Text>
                </Pressable>
              ) : null}

              {/* 书架空态时不重复展示第二个导入按钮，非空态或其它分段展示唯一 + 导入 */}
              {!(mainTab === 'shelf' && isCompletelyEmptyShelf) ? (
                <Pressable
                  onPress={handleOpenImportModal}
                  hitSlop={resolveTouchHitSlop(36)}
                  accessibilityRole="button"
                  accessibilityLabel="导入图书，支持 TXT、Markdown、DOCX、PDF、EPUB"
                  style={({ pressed }) => [
                    styles.headerImportPrimaryBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <PlusIcon size={12.5} color="#FFFFFF" />
                  <Text
                    style={[styles.headerImportPrimaryText, WEB_NOWRAP_STYLE]}
                  >
                    导入
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* 3B1 顶部 3 段丝绒弹簧滑块：书房书架 / 笔记书签 / 精选讲解 */}
          <View
            style={styles.segmentWrap}
            accessibilityRole="tablist"
            onLayout={(e) => setSegTrackWidth(e.nativeEvent.layout.width)}
          >
            {segItemWidth > 0 ? (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.segmentSlidingThumb,
                  {
                    width: segItemWidth,
                    transform: [{ translateX: segTranslateX }],
                  },
                ]}
              />
            ) : null}

            {(
              [
                ['shelf', '我的书', userBooks.length],
                [
                  'notes',
                  '笔记',
                  noteCount,
                ],
                ['guides', '练习', SCENARIOS.length],
              ] as const
            ).map(([key, label, count]) => {
              const active = mainTab === key;
              return (
                <Pressable
                  key={key}
                  onPress={() => {
                    setMainTab(key);
                    if (key === 'notes') setNoteView('all');
                    if (key !== 'shelf') {
                      setShelfManageMode(false);
                      setSelectedManageBookIds([]);
                    }
                  }}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  hitSlop={resolveTouchHitSlop(40)}
                  style={styles.segmentBtn}
                >
                  <Text
                    style={[
                      styles.segmentLabel,
                      active && styles.segmentLabelActive,
                      WEB_NOWRAP_STYLE,
                    ]}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                  {count > 0 ? (
                    <Text
                      style={[
                        styles.segmentCountInline,
                        active && styles.segmentCountInlineActive,
                      ]}
                    >
                      {count}
                    </Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>

          {mainTab === 'shelf'
            ? renderShelfTab()
            : mainTab === 'notes'
              ? renderNotesTab()
              : renderGuidesTab()}
        </ScreenShell>
      </Animated.View>

      {editingNote ? <ReadingNoteEditor key={editingNote.id} item={editingNote}
        onClose={() => setEditingNote(null)} /> : null}

      {/* 批量彻底删除二次确认弹窗 */}
      <SheetModal
        visible={batchDeleteOpen && selectedManageBooks.length > 0}
        onClose={() => !batchDeleting && setBatchDeleteOpen(false)}
        title={`彻底删除选中的 ${selectedManageBooks.length} 本书？`}
        subtitle="此操作会删除本机数据库中的这些书籍正文，无法撤销"
        footer={
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <SecondaryButton
              label="取消"
              fullWidth={false}
              disabled={batchDeleting}
              style={{ flex: 1 }}
              onPress={() => setBatchDeleteOpen(false)}
            />
            <Pressable
              onPress={() => void handleConfirmBatchDeleteBooks()}
              disabled={batchDeleting}
              accessibilityRole="button"
              accessibilityLabel={`确认彻底删除选中的 ${selectedManageBooks.length} 本书`}
              style={({ pressed }) => [
                {
                  flex: 1.3,
                  minHeight: 46,
                  borderRadius: 23,
                  backgroundColor: '#C94433',
                  alignItems: 'center',
                  justifyContent: 'center',
                  paddingHorizontal: 16,
                },
                (batchDeleting || pressed) && styles.pressed,
              ]}
            >
              <Text
                style={{
                  color: '#FFFFFF',
                  fontSize: 14,
                  fontWeight: '700',
                }}
              >
                {batchDeleting
                  ? '正在删除…'
                  : `确认彻底删除 (${selectedManageBooks.length})`}
              </Text>
            </Pressable>
          </View>
        }
      >
        {(() => {
          const totalChapters = selectedManageBooks.reduce(
            (sum, b) => sum + b.chapters.length,
            0
          );
          const totalCards = selectedManageBooks.reduce(
            (sum, b) => sum + b.totalCards,
            0
          );
          const selectedBookIds = new Set(selectedManageBooks.map((b) => b.id));
          const selectedCardIds = new Set(
            selectedManageBooks.flatMap((b) =>
              b.chapters.flatMap((ch) => ch.cards.map((c) => c.id))
            )
          );
          const batchNoteCount = readingNotes.filter(
            (n) => selectedBookIds.has(n.bookId) || selectedCardIds.has(n.cardId)
          ).length;
          const previewTitles = selectedManageBooks
            .slice(0, 5)
            .map((b) => `《${b.title}》`)
            .join('、');
          const titlesSummary =
            selectedManageBooks.length > 5
              ? `${previewTitles} 等共 ${selectedManageBooks.length} 本`
              : previewTitles;

          return (
            <View style={{ gap: 14, paddingBottom: 4 }}>
              <Text style={{ fontSize: 14, lineHeight: 22, color: activePalette.ink }}>
                将从本机永久删除 {titlesSummary}（共 {totalChapters} 章 / {totalCards} 节正文、阅读进度、书签与封面缓存），释放本机存储空间。
              </Text>
              <Text style={{ fontSize: 13, lineHeight: 20, color: activePalette.muted }}>
                来自在线书源的图书删除后，书城会恢复为未下载状态，之后仍可随时重新下载。
              </Text>
              {batchNoteCount > 0 ? (
                <Pressable
                  onPress={() => setBatchDeleteNotes((prev) => !prev)}
                  disabled={batchDeleting}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: batchDeleteNotes }}
                  style={({ pressed }) => [
                    {
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      padding: 12,
                      borderRadius: 14,
                      backgroundColor: activePalette.surfaceSubtle,
                      borderWidth: 1,
                      borderColor: activePalette.hairline,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 6,
                      borderWidth: 1.5,
                      borderColor: batchDeleteNotes ? '#C94433' : activePalette.muted,
                      backgroundColor: batchDeleteNotes ? '#C94433' : 'transparent',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {batchDeleteNotes ? <CheckIcon size={13} color="#FFFFFF" /> : null}
                  </View>
                  <Text style={{ flex: 1, fontSize: 13.5, color: activePalette.ink }}>
                    同时删除这 {selectedManageBooks.length} 本书的 {batchNoteCount} 条划线笔记（取消勾选则保留在「笔记」中）
                  </Text>
                </Pressable>
              ) : null}
            </View>
          );
        })()}
      </SheetModal>

      {/* 书架管理操作菜单（长按书封或管理模式点击触发） */}
      <SheetModal
        visible={actionMenuBook !== null}
        onClose={() => !pinningBook && !deletingBook && closeBookActions()}
        title={
          editingCover
            ? '自选封面'
            : confirmingDelete && actionMenuBook
              ? `彻底删除《${actionMenuBook.title}》？`
              : actionMenuBook
                ? `《${actionMenuBook.title}》`
                : '书架管理'
        }
        subtitle={
          editingCover
            ? actionMenuBook?.title
            : confirmingDelete
              ? '此操作会删除本机数据库中的本书正文，无法撤销'
              : actionMenuBook
                ? `${actionMenuBook.categoryLabel} · ${actionMenuBook.chapters.length} 章 · 阅读进度 ${actionMenuBook.readProgressPercent}%`
                : undefined
        }
        footer={
          editingCover ? undefined : confirmingDelete && actionMenuBook ? (
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <SecondaryButton
                label="取消"
                fullWidth={false}
                disabled={deletingBook}
                style={{ flex: 1 }}
                onPress={() => setConfirmingDelete(false)}
              />
              <Pressable
                onPress={() => void handleConfirmDeleteBook(actionMenuBook)}
                disabled={deletingBook}
                accessibilityRole="button"
                accessibilityLabel={`确认彻底删除《${actionMenuBook.title}》`}
                style={({ pressed }) => [
                  {
                    flex: 1.25,
                    minHeight: 46,
                    borderRadius: 23,
                    backgroundColor: '#C94433',
                    alignItems: 'center',
                    justifyContent: 'center',
                    paddingHorizontal: 16,
                  },
                  (deletingBook || pressed) && styles.pressed,
                ]}
              >
                <Text
                  style={{
                    color: '#FFFFFF',
                    fontSize: 14,
                    fontWeight: '700',
                  }}
                >
                  {deletingBook ? '正在删除…' : '确认彻底删除'}
                </Text>
              </Pressable>
            </View>
          ) : (
            <SecondaryButton
              label="取消"
              disabled={pinningBook}
              onPress={closeBookActions}
            />
          )
        }
      >
        {editingCover && actionMenuBook ? (
          <ShelfCoverEditor key={actionMenuBook.id} book={actionMenuBook} onClose={closeBookActions}/>
        ) : confirmingDelete && actionMenuBook ? (() => {
          const bookCardIds = new Set(
            actionMenuBook.chapters.flatMap((ch) => ch.cards.map((c) => c.id))
          );
          const bookNoteCount = readingNotes.filter(
            (n) => n.bookId === actionMenuBook.id || bookCardIds.has(n.cardId)
          ).length;
          return (
            <View style={{ gap: 14, paddingBottom: 4 }}>
              <Text style={{ fontSize: 14, lineHeight: 22, color: activePalette.ink }}>
                将从本机永久删除《{actionMenuBook.title}》的全部 {actionMenuBook.chapters.length} 章（{actionMenuBook.totalCards} 节）正文、阅读进度、书签与封面缓存，释放本机存储空间。
              </Text>
              <Text style={{ fontSize: 13, lineHeight: 20, color: activePalette.muted }}>
                若该书来自在线书源，删除后书城会恢复为未下载状态，之后仍可随时重新下载。
              </Text>
              {bookNoteCount > 0 ? (
                <Pressable
                  onPress={() => setDeleteBookNotes((prev) => !prev)}
                  disabled={deletingBook}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: deleteBookNotes }}
                  style={({ pressed }) => [
                    {
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 10,
                      padding: 12,
                      borderRadius: 14,
                      backgroundColor: activePalette.surfaceSubtle,
                      borderWidth: 1,
                      borderColor: activePalette.hairline,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 6,
                      borderWidth: 1.5,
                      borderColor: deleteBookNotes ? '#C94433' : activePalette.muted,
                      backgroundColor: deleteBookNotes ? '#C94433' : 'transparent',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {deleteBookNotes ? <CheckIcon size={13} color="#FFFFFF" /> : null}
                  </View>
                  <Text style={{ flex: 1, fontSize: 13.5, color: activePalette.ink }}>
                    同时删除本书的 {bookNoteCount} 条划线笔记（取消勾选则保留在「笔记」中）
                  </Text>
                </Pressable>
              ) : null}
            </View>
          );
        })() : actionMenuBook ? (
          <View style={styles.bookActionSheetBody}>
            <View style={styles.bookActionPreviewRow}>
              <View style={styles.bookActionCoverWrap}>
                <BookCover
                  size="sm"
                  fluid
                  coverUri={actionMenuBook.coverUri}
                  coverColor={actionMenuBook.coverColor}
                  coverAccent={actionMenuBook.coverAccent}
                  title={actionMenuBook.title}
                  author={actionMenuBook.author}
                  categoryLabel={actionMenuBook.categoryLabel}
                  source={actionMenuBook.source}
                  localOnly={actionMenuBook.localOnly}
                  showBadge={false}
                />
              </View>
              <View style={styles.bookActionInfoCol}>
                <Text style={styles.bookActionAuthor} numberOfLines={1}>
                  {actionMenuBook.author || '我的书架'}
                </Text>
                <Text style={styles.bookActionProgress}>
                  已读 {actionMenuBook.readCardsCount} /{' '}
                  {actionMenuBook.totalCards} 节 · 掌握度{' '}
                  {actionMenuBook.masteryPercent}%
                </Text>
                <View style={styles.bookActionBadgeRow}>
                  <Badge
                    label={getShelfBookOriginMeta(actionMenuBook).label}
                    tone={getShelfBookOriginMeta(actionMenuBook).tone}
                  />
                  <Badge
                    label={getPrivacyBadgeMeta(actionMenuBook.privacyScope).label}
                    tone={getPrivacyBadgeMeta(actionMenuBook.privacyScope).tone}
                  />
                </View>
              </View>
            </View>

            <View style={styles.bookActionList}>
              <Pressable
                onPress={() => void handlePinBookToTop(actionMenuBook)}
                disabled={pinningBook}
                accessibilityRole="button"
                accessibilityLabel={`置顶继续阅读《${actionMenuBook.title}》`}
                style={({ pressed }) => [
                  styles.bookActionRowBtn,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.bookActionRowCopy}>
                  <Text style={styles.bookActionRowTitle}>置顶继续阅读</Text>
                  <Text style={styles.bookActionRowSub}>
                    设为首页与书架「最近阅读」首位
                  </Text>
                </View>
                <ChevronIcon size={16} color={activePalette.pine} />
              </Pressable>

              <Pressable
                onPress={() => {
                  const target = actionMenuBook;
                  const { cardId } = resolveBookTargetCard(target);
                  setActionMenuBook(null);
                  openBookAtCard(target.id, cardId, { openToc: true });
                }}
                accessibilityRole="button"
                accessibilityLabel={`查看《${actionMenuBook.title}》章节目录`}
                style={({ pressed }) => [
                  styles.bookActionRowBtn,
                  styles.bookActionRowBorder,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.bookActionRowCopy}>
                  <Text style={styles.bookActionRowTitle}>查看目录</Text>
                  <Text style={styles.bookActionRowSub}>
                    直接打开全书章节目录抽屉定位跳转
                  </Text>
                </View>
                <ChevronIcon size={16} color={activePalette.muted} />
              </Pressable>

              <Pressable
                onPress={() => {
                  const target = actionMenuBook;
                  const { cardId } = resolveBookTargetCard(target);
                  setActionMenuBook(null);
                  openBookAtCard(target.id, cardId);
                }}
                accessibilityRole="button"
                accessibilityLabel={`立即阅读《${actionMenuBook.title}》`}
                style={({ pressed }) => [
                  styles.bookActionRowBtn,
                  styles.bookActionRowBorder,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.bookActionRowCopy}>
                  <Text style={styles.bookActionRowTitle}>进入阅读</Text>
                  <Text style={styles.bookActionRowSub}>
                    从上次停留小节继续沉浸阅读
                  </Text>
                </View>
                <ChevronIcon size={16} color={activePalette.muted} />
              </Pressable>

              <Pressable
                onPress={() => {
                  const target = actionMenuBook;
                  setActionMenuBook(null);
                  void handleOpenVoicePracticeForBook(target);
                }}
                accessibilityRole="button"
                accessibilityLabel={`用《${actionMenuBook.title}》开口对话`}
                style={({ pressed }) => [
                  styles.bookActionRowBtn,
                  styles.bookActionRowBorder,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.bookActionRowCopy}>
                  <Text style={styles.bookActionRowTitle}>用这本开口对话</Text>
                  <Text style={styles.bookActionRowSub}>
                    锁定当前章节进入语音对话
                  </Text>
                </View>
                <ChevronIcon size={16} color={activePalette.pine} />
              </Pressable>

              {actionMenuBook.source === 'user' && (
                <Pressable
                  onPress={() => setEditingCover(true)} disabled={pinningBook}
                  accessibilityRole="button" accessibilityLabel={`更换《${actionMenuBook.title}》封面`}
                  style={({ pressed }) => [styles.bookActionRowBtn, styles.bookActionRowBorder, pressed && styles.pressed]}>
                  <View style={styles.bookActionRowCopy}>
                    <Text style={styles.bookActionRowTitle}>更换封面</Text>
                    <Text style={styles.bookActionRowSub}>从本机选图，随时可恢复原封面</Text>
                  </View>
                  <ChevronIcon size={16} color={activePalette.pine}/>
                </Pressable>
              )}

              <Pressable
                onPress={() => handleRemoveBookFromShelf(actionMenuBook)}
                disabled={pinningBook || deletingBook}
                accessibilityRole="button"
                accessibilityLabel={`从书架隐藏《${actionMenuBook.title}》`}
                style={({ pressed }) => [
                  styles.bookActionRowBtn,
                  styles.bookActionRowBorder,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.bookActionRowCopy}>
                  <Text style={styles.bookActionRowTitle}>从书架隐藏</Text>
                  <Text style={styles.bookActionRowSub}>
                    仅从列表隐藏，保留本机正文与笔记（管理模式可恢复）
                  </Text>
                </View>
              </Pressable>

              <Pressable
                onPress={() => {
                  setDeleteBookNotes(true);
                  setConfirmingDelete(true);
                }}
                disabled={pinningBook || deletingBook}
                accessibilityRole="button"
                accessibilityLabel={`彻底删除《${actionMenuBook.title}》`}
                style={({ pressed }) => [
                  styles.bookActionRowBtn,
                  styles.bookActionRowBorder,
                  pressed && styles.pressed,
                ]}
              >
                <View style={styles.bookActionRowCopy}>
                  <Text style={styles.bookActionRowDanger}>彻底删除本书</Text>
                  <Text style={styles.bookActionRowSub}>
                    从本机删除全部章节正文、进度与封面缓存，释放空间
                  </Text>
                </View>
              </Pressable>
            </View>
          </View>
        ) : null}
      </SheetModal>

      {/* 本地导入图书与预览弹窗（直接传 bytes/fileName/mimeType，严禁虚假承诺零截断） */}
      <SheetModal
        visible={importOpen}
        onClose={handleCloseImportModal}
        title={
          importedSuccess
            ? '已加入书架'
            : importPreview
              ? `识别 ${importPreview.totalRealChapters} 章 · ${importPreview.cards.length} 节`
              : '导入图书或笔记'
        }
        subtitle={
          importedSuccess
            ? `《${importedSuccess.bookTitle}》已整理好，可以开始阅读了。`
            : importPreview
              ? previewHasAnyRiskOrWarning
                ? '有些内容可能缺失，请核对下方提示。'
                : '预览在本机完成。长章节会分成几个小节。'
              : '可选 TXT、Markdown、DOCX、PDF 和 EPUB。'
        }
        footer={
          importedSuccess ? (
            <View style={styles.modalFooterRow}>
              <SecondaryButton
                label="留在书架"
                fullWidth={false}
                style={styles.modalCancelBtn}
                onPress={handleCloseImportModal}
              />
              <PrimaryButton
                label="立即阅读"
                icon={<BookIcon size={16} color="#FFFFFF" />}
                fullWidth={false}
                style={styles.modalConfirmBtn}
                onPress={() => {
                  const targetBookId = importedSuccess.bookId;
                  setImportOpen(false);
                  setImportedSuccess(null);
                  openBookAtCard(targetBookId);
                }}
              />
            </View>
          ) : importPreview ? (
            <View style={styles.modalFooterRow}>
              <SecondaryButton
                label={importingOnline ? '停止精炼' : '返回修改'}
                fullWidth={false}
                style={styles.modalCancelBtn}
                disabled={previewing || (committing && !importingOnline)}
                onPress={() => {
                  if (importingOnline) {
                    importJob.current?.abort();
                    return;
                  }
                  setImportPreview(null);
                  setLocalOnly(true);
                  setRefineError('');
                }}
              />
              <PrimaryButton
                label={willImportCount === 0
                  ? matchedEdition ? '打开已有版本' : '没有新内容'
                  : localOnly
                    ? `确认入架 (${willImportCount} 节)`
                    : !canRefine ? '设置文字 AI' : `确认发送 ${willImportCount} 节`}
                fullWidth={false}
                style={styles.modalConfirmBtn}
                loading={committing}
                disabled={committing || previewing || (!matchedEdition && !willImportCount)}
                onPress={() => {
                  if (matchedEdition && !willImportCount) {
                    handleCloseImportModal();
                    openBookAtCard(matchedEdition.id, resolveBookTargetCard(matchedEdition).cardId);
                  } else void handleCommitImport();
                }}
              />
            </View>
          ) : (
            <View style={styles.modalFooterRow}>
              <SecondaryButton
                label="取消"
                fullWidth={false}
                style={styles.modalCancelBtn}
                disabled={previewing || pickingFile}
                onPress={handleCloseImportModal}
              />
              <PrimaryButton
                label={importSourceMode === 'file' && !pickedLocalFile ? '选择文件' : '预览章节'}
                icon={<SparkIcon size={16} color="#FFFFFF" />}
                fullWidth={false}
                style={styles.modalConfirmBtn}
                loading={previewing}
                disabled={pickingFile || previewing || (importSourceMode === 'paste' && !importRawText.trim())}
                onPress={() => void handleGeneratePreview()}
              />
            </View>
          )
        }
      >
        {importedSuccess ? (
          <View style={styles.importSuccessWrap}>
            <BookCover
              size="lg"
              coverUri={importedSuccess.bookCoverUri}
              coverColor={importedSuccess.bookCoverColor}
              coverAccent={importedSuccess.bookCoverAccent}
              title={importedSuccess.bookTitle}
              author={importedSuccess.bookAuthor}
              categoryLabel={importedSuccess.categoryLabel}
              source="user"
              localOnly
              showBadge={false}
            />
            <Text style={styles.importSuccessTitle}>
              《{importedSuccess.bookTitle}》
            </Text>
            <Text style={styles.importSuccessMeta}>
              识别 {importedSuccess.totalRealChapters} 章 · 已入架{' '}
              {importedSuccess.createdCount} 节
              {importedSuccess.skippedCount > 0
                ? `（已跳过 ${importedSuccess.skippedCount} 条重复）`
                : ''}
            </Text>
            <Badge
              label={importedSuccess.localOnly ? '已存到本机' : 'AI 要点已保存 · 仍受本机保护'}
              tone="sage"
            />
          </View>
        ) : !importPreview ? (
          <View style={styles.importFormStack}>
            {/* 来源模式切换：上传本地电子书 vs 粘贴读书笔记 */}
            <View style={styles.importModeRow}>
              <Pressable
                onPress={() => setImportSourceMode('file')}
                style={[
                  styles.importModeChip,
                  importSourceMode === 'file' && styles.importModeChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.importModeText,
                    importSourceMode === 'file' && styles.importModeTextActive,
                  ]}
                >
                  本地文件
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setImportSourceMode('paste')}
                style={[
                  styles.importModeChip,
                  importSourceMode === 'paste' && styles.importModeChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.importModeText,
                    importSourceMode === 'paste' && styles.importModeTextActive,
                  ]}
                >
                  粘贴文字 / 读书笔记
                </Text>
              </Pressable>
            </View>

            {importSourceMode === 'file' ? (
              <View style={styles.uploadBox}>
                <SecondaryButton
                  label={
                    pickingFile || previewing
                      ? '正在读取并解析章节结构…'
                      : pickedLocalFile
                        ? `重新选择文件（当前：${pickedLocalFile.fileName}）`
                        : '选择本地文件'
                  }
                  icon={<BookIcon size={16} color={activePalette.pine} />}
                  loading={pickingFile || previewing}
                  onPress={() => void handlePickLocalFile()}
                />
                {pickedLocalFile ? (
                  <Text style={styles.pickedMetaText} numberOfLines={1}>
                    {pickedLocalFile.fileName}
                  </Text>
                ) : null}
                {pickerNotice ? (
                  <View style={styles.amberAlertBox} accessibilityRole="alert">
                    <Text style={styles.amberAlertTitle}>文件解析提示</Text>
                    <Text style={styles.amberAlertText}>{pickerNotice}</Text>
                  </View>
                ) : null}
              </View>
            ) : (
              <View style={styles.formField}>
                <Text style={styles.formLabel}>正文内容</Text>
                <TextInput
                  value={importRawText}
                  onChangeText={setImportRawText}
                  multiline
                  textAlignVertical="top"
                  placeholder="粘贴电子书章节或读书摘录（支持 # Markdown 标题或「第一章」自动分章）"
                  placeholderTextColor={activePalette.subtle}
                  style={[styles.textInput, styles.textArea]}
                />
              </View>
            )}

            <View style={styles.formField}>
              <Text style={styles.formLabel}>书名（留空自动识别）</Text>
              <TextInput
                value={importTitle}
                onChangeText={setImportTitle}
                placeholder="例如：非暴力沟通 / 掌控谈话"
                placeholderTextColor={activePalette.subtle}
                style={styles.textInput}
              />
            </View>

            <View style={styles.formField}>
              <Text style={styles.formLabel}>作者（选填）</Text>
              <TextInput
                value={importAuthor}
                onChangeText={setImportAuthor}
                placeholder="例如：马歇尔·卢森堡"
                placeholderTextColor={activePalette.subtle}
                style={styles.textInput}
              />
            </View>

            <View style={styles.formField}>
              <Text style={styles.formLabel}>无图书封配色{manualColor ? '' : ' · 已按书架搭配'}</Text>
              <View style={styles.coverPaletteRow}>
                {BOOK_COVER_PALETTE.map((opt) => {
                  const selected =
                    importCoverColor.toLowerCase() ===
                    opt.coverColor.toLowerCase();
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityLabel={'选用' + opt.label + '书封'}
                      onPress={() => setManualColor(opt.coverColor)}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      style={[
                        styles.colorSwatch,
                        selected && styles.colorSwatchActive,
                      ]}
                    >
                      <View
                        style={[
                          styles.colorCircle,
                          { backgroundColor: opt.coverColor },
                        ]}
                      >
                        {selected ? (
                          <CheckIcon size={11} color="#FFFFFF" />
                        ) : null}
                      </View>
                      <Text style={styles.colorLabel}>{opt.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.formField}>
              <Text style={styles.formLabel}>归属分类</Text>
              <View style={styles.dimChipWrap}>
                {LIBRARY_TOPICS.map((topic) => {
                  const active = importDim === topic.key;
                  return (
                    <Pressable
                      key={topic.key}
                      onPress={() => setImportDim(topic.key)}
                      style={[styles.dimChip, active && styles.dimChipActive]}
                    >
                      <Text
                        style={[
                          styles.dimChipText,
                          active && styles.dimChipTextActive,
                        ]}
                      >
                        {topic.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <Text style={styles.toggleSub}>
              先在本机解析和查重，预览后可选择是否使用 AI 精炼。
            </Text>
          </View>
        ) : (
          <View style={styles.previewWrap}>
            {/* 书封与真实章节概览 */}
            <View style={styles.previewBookHero}>
              <BookCover
                size="sm"
                coverUri={importPreview.bookCoverUri}
                coverColor={importPreview.bookCoverColor || importCoverColor}
                coverAccent={resolveCoverAccentForColor(
                  importPreview.bookCoverColor || importCoverColor
                )}
                title={importPreview.bookTitle}
                author={importPreview.bookAuthor}
                categoryLabel={
                  LIBRARY_TOPICS.find((t) => t.key === importDim)?.label
                }
                source="user"
                localOnly
                showBadge={false}
              />
              <View style={styles.previewBookInfo}>
                <Text style={styles.previewBookTitle} numberOfLines={2}>
                  《{importPreview.bookTitle}》
                </Text>
                <Text style={styles.previewBookAuthor} numberOfLines={1}>
                  {importPreview.bookAuthor || '我的导入'}
                </Text>
                <View style={styles.previewStatsBadge}>
                  <Text style={styles.previewStatsBadgeText}>
                    识别 {importPreview.totalRealChapters} 章 ·{' '}
                    {importPreview.cards.length} 节正文
                  </Text>
                </View>
              </View>
            </View>

            <View style={styles.previewModeCard}>
              <View style={styles.previewModeRow}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityLabel="仅本机阅读"
                  accessibilityState={{ checked: localOnly }}
                  onPress={() => { setLocalOnly(true); setRefineError(''); }}
                  disabled={committing}
                  style={[
                    styles.previewModeChip,
                    localOnly && styles.previewModeChipGreen,
                  ]}
                >
                  <Text
                    style={[
                      styles.previewModeText,
                      localOnly && styles.previewModeTextGreen,
                    ]}
                  >
                    仅本机阅读
                  </Text>
                </Pressable>
                {!localOnlyLockedByRisk &&
                !importPreview.forcedLocalOnly &&
                !importPreview.requiresLocalReview ? (
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityLabel="全书 AI 精炼"
                    accessibilityState={{ checked: !localOnly }}
                    onPress={() => { setLocalOnly(false); setRefineError(''); }}
                    disabled={previewing || committing}
                    style={[
                      styles.previewModeChip,
                      !localOnly && styles.previewModeChipWarm,
                    ]}
                  >
                    <Text
                      style={[
                        styles.previewModeText,
                        !localOnly && styles.previewModeTextWarm,
                      ]}
                    >
                      全书 AI 精炼
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {importingOnline ? (
                <View style={styles.previewLoadingRow} accessibilityLiveRegion="polite">
                  <ActivityIndicator size="small" color={activePalette.pine} />
                  <Text style={styles.previewLoadingText}>
                    精炼进度 {completedSections} / {willImportCount} 节
                  </Text>
                </View>
              ) : (
                <Text style={styles.aiEstimateMeta}>
                  {localOnly
                    ? '正文留在本机。阅读时也可以单独选择一章精炼。'
                    : !canRefine
                      ? '请先连接文字 AI。设置完成后回到这里确认发送。'
                      : `将向 ${serviceHost}（${activeText?.model}）逐节发送标题和正文。预计调用 ${willImportCount} 次，服务商可能收费。完成后自动入架，后续仍受本机保护。`}
                </Text>
              )}
              {refineError ? <Text style={styles.amberAlertText} accessibilityRole="alert">{refineError}</Text> : null}
            </View>

            {/* 诚实告警门禁：有 warnings / requiresLocalReview / forcedLocalOnly 时绝不显示零截断承诺！ */}
            {previewHasAnyRiskOrWarning ? (
              <View style={styles.amberAlertBox} accessibilityRole="alert">
                <Text style={styles.amberAlertTitle}>
                  检测到文档解析提醒（请核对后再入架）
                </Text>
                {previewWarnings.map((warn, idx) => (
                  <Text key={`${warn}-${idx}`} style={styles.amberAlertText}>
                    • {warn}
                  </Text>
                ))}
                {previewWarnings.length === 0 ? (
                  <Text style={styles.amberAlertText}>
                    • 文档触发本机复核保护，已自动锁定为仅本机使用，不向外部 AI 发送正文。
                  </Text>
                ) : null}
              </View>
            ) : null}

            {duplicateCount > 0 ? (
              <View style={styles.dupBox}>
                <Text style={styles.dupTitle}>
                  {matchedEdition ? `正文与书架里的《${matchedEdition.title}》相同` : `发现 ${duplicateCount} 节内容与书架或文档内其他小节重复`}
                </Text>
                <Text style={styles.dupLabel}>
                  {!skipDuplicates ? '将完整保留目录和正文。' : !willImportCount
                    ? '如需单独入架，请关闭下方的跳过选项。'
                    : `将跳过 ${duplicateCount} 节，保留 ${willImportCount} 节，目录可能不完整。`}
                </Text>
                <View style={styles.dupSwitchRow}>
                  <Text style={styles.dupLabel}>跳过重复章节</Text>
                  <Switch
                    accessibilityLabel="跳过重复章节"
                    value={skipDuplicates}
                    disabled={committing}
                    onValueChange={setSkipDuplicates}
                    trackColor={{
                      false: colors.border.subtle,
                      true: INK_GREEN,
                    }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>
            ) : null}

            {/* 按真实章节归组预览（限制首屏展示前 12 章，超长书提示总章数避免弹窗卡顿） */}
            <View style={styles.chapterPreviewList}>
              {previewChapterGroups.slice(0, 12).map((group) => (
                <View key={group.key} style={styles.chapterPreviewItem}>
                  <View style={styles.chapterPreviewHead}>
                    <Text style={styles.chapterPreviewIdx}>
                      {String(group.chapterIndex).padStart(2, '0')}
                    </Text>
                    <Text
                      style={styles.chapterPreviewName}
                      numberOfLines={1}
                    >
                      {group.chapterTitle}
                    </Text>
                    <Badge label={skipDuplicates && group.cards.some(card => !retained.has(card))
                      ? group.cards.every(card => !retained.has(card))
                        ? '将跳过' : `保留 ${group.cards.filter(card => retained.has(card)).length} 节`
                      : `${group.cards.length} 节`} tone="neutral" />
                  </View>
                </View>
              ))}
              {previewChapterGroups.length > 12 ? (
                <Text style={styles.chapterMoreHint}>
                  还有 {previewChapterGroups.length - 12} 章未在预览中展示，入架范围以去重选择为准。
                </Text>
              ) : null}
            </View>
          </View>
        )}
      </SheetModal>
    </View>
  );
}

const studyBookStyles = StyleSheet.create({
  studyBookOuter: {
    alignItems: 'center',
    flexShrink: 0,
  },
  studyBookBody: {
    position: 'relative',
    borderTopLeftRadius: 3,
    borderBottomLeftRadius: 3,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
  },
  studyBookNativeShadow: {
    shadowColor: '#121C18',
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: { width: -2, height: 6 },
    elevation: 4,
  },
  studyBookInnerClip: {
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
  studyBookPageEdge: {
    position: 'absolute',
    right: -3,
    top: 2.5,
    bottom: 2.5,
    width: 3,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: '#F3ECE0',
  },
  studyBookSpineOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 6,
    flexDirection: 'row',
  },
  studyBookSpineDark: {
    width: 3.5,
    height: '100%',
    backgroundColor: 'rgba(0,0,0,0.22)',
  },
  studyBookSpineLight: {
    width: 1.5,
    height: '100%',
    backgroundColor: 'rgba(255,255,255,0.24)',
  },
  studyBookRibbon: {
    position: 'absolute',
    bottom: -5,
    right: 7,
    width: 5,
    height: 10,
    backgroundColor: '#D6A254',
    zIndex: 2,
  },
  studyManageCheckBadge: {
    position: 'absolute',
    top: -6,
    right: -6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.8,
    borderColor: 'rgba(27,33,30,0.3)',
    backgroundColor: 'rgba(255,255,255,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 6,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 2px 6px rgba(18,28,24,0.22)' } as unknown as ViewStyle)
      : {}),
  },
  studyManageCheckBadgeSelected: {
    backgroundColor: INK_GREEN,
    borderColor: '#FFFFFF',
  },
  studyLocalLockBadge: {
    position: 'absolute',
    top: -4,
    right: -5,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(27, 33, 30, 0.84)',
    borderWidth: 2,
    borderColor: PAPER_CANVAS,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 5,
  },
  studyBookSeatShadow: {
    height: 4,
    marginTop: 2,
    borderRadius: 999,
    backgroundColor:
      Platform.OS === 'web' ? 'transparent' : 'rgba(24,30,26,0.12)',
  },
});

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const cardSurface = isDark
    ? palette.surfaceTranslucent
    : Platform.OS === 'android'
      ? palette.surfaceAndroid
      : palette.surfaceTranslucent;
  const solidSurface = isDark ? palette.surfaceSubtle : palette.surface;
  const pineSolid = isDark ? '#18755A' : palette.pine;
  const warmAccent = isDark ? palette.warm : '#B54A18';
  const dangerColor = isDark ? '#FF7B66' : '#C94433';
  const glassShadow: ViewStyle =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(22px) saturate(160%)',
          WebkitBackdropFilter: 'blur(22px) saturate(160%)',
          boxShadow: isDark
            ? '0 12px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
            : '0 8px 26px rgba(24,36,30,0.045), 0 1px 2px rgba(24,36,30,0.02)',
        } as unknown as ViewStyle)
      : {
          shadowColor: '#18241E',
          shadowOpacity: isDark ? 0.28 : 0.06,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 2,
        };
  const pillShadow: ViewStyle =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(18px) saturate(150%)',
          WebkitBackdropFilter: 'blur(18px) saturate(150%)',
          boxShadow: isDark
            ? '0 6px 18px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
            : '0 4px 12px rgba(24,36,30,0.038)',
        } as unknown as ViewStyle)
      : {
          shadowColor: '#18241E',
          shadowOpacity: isDark ? 0.24 : 0.05,
          shadowRadius: 8,
          shadowOffset: { width: 0, height: 2 },
          elevation: 1,
        };

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: palette.canvas,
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
    pressed: {
      opacity: 0.8,
    },
    tactilePressed: {
      opacity: 0.9,
      transform: [{ scale: 0.96 }],
    },

    // 3B1 顶栏
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 2,
      marginTop: 0,
      marginBottom: 10,
    },
    topBarWide: {
      marginTop: 6,
      marginBottom: 16,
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
      color: palette.ink,
      letterSpacing: -0.2,
    },
    pageTitleWide: {
      fontSize: 26,
    },
    bookCountPill: {
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: radius.pill,
      backgroundColor: palette.pineSoft,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.pineBorder,
    },
    bookCountPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    topBarActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexShrink: 0,
    },
    headerManageBtn: {
      minHeight: 40,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
      backgroundColor: palette.glassPillBg,
      borderWidth: 1,
      borderColor: isDark ? palette.hairlineStrong : palette.hairline,
      alignItems: 'center',
      justifyContent: 'center',
      ...pillShadow,
    },
    headerManageBtnActive: {
      backgroundColor: palette.warm,
      borderColor: palette.warm,
    },
    headerManageText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.ink,
    },
    headerManageTextActive: {
      color: '#FFFFFF',
    },
    headerImportPrimaryBtn: {
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
      backgroundColor: pineSolid,
      flexShrink: 0,
      ...(Platform.OS === 'web'
        ? ({ boxShadow: isDark ? '0 4px 14px rgba(76,224,168,0.22)' : '0 4px 12px rgba(25,94,71,0.20)' } as unknown as ViewStyle)
        : {}),
    },
    headerImportPrimaryText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: '#FFFFFF',
    },

    // 3B1 顶部 3 段丝绒弹簧滑块
    segmentWrap: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(25, 74, 59, 0.065)',
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: radius.pill,
      padding: 4,
      marginBottom: 14,
    },
    segmentSlidingThumb: {
      position: 'absolute',
      top: 4,
      bottom: 4,
      left: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? palette.surfaceElevated : '#FFFFFF',
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? palette.hairlineStrong : 'transparent',
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 4px 14px rgba(0,0,0,0.40), inset 0 1px 0 rgba(255,255,255,0.18)'
              : '0 3px 10px rgba(24,36,30,0.08), 0 1px 2px rgba(24,36,30,0.04)',
          } as unknown as ViewStyle)
        : {
            shadowColor: '#18241E',
            shadowOpacity: isDark ? 0.3 : 0.08,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          }),
    },
    segmentBtn: {
      flex: 1,
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingVertical: 8,
      paddingHorizontal: 8,
      borderRadius: radius.pill,
      zIndex: 1,
    },
    segmentLabel: {
      fontSize: 12.5,
      fontWeight: '500',
      color: palette.muted,
    },
    segmentLabelActive: {
      color: palette.pine,
      fontWeight: '700',
    },
    segmentCountInline: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.subtle,
    },
    segmentCountInlineActive: {
      color: palette.pine,
      opacity: 0.9,
    },

    sectionStack: {
      gap: 16,
      paddingBottom: 16,
    },

    // 3B1 正在精读主卡（左书右文 + 暖光扫过 + 双钮）
    heroReadingCard: {
      minHeight: 169,
      justifyContent: 'center',
      backgroundColor: cardSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 22,
      padding: 14,
      position: 'relative',
      overflow: 'hidden',
      ...glassShadow,
    },
    heroSheenOverlay: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: '42%',
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: isDark
              ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent)'
              : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.42), transparent)',
          } as unknown as ViewStyle)
        : {}),
    },
    heroReadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      zIndex: 1,
    },
    heroCoverWrap: {
      paddingLeft: 2,
      flexShrink: 0,
    },
    heroCopyCol: {
      flex: 1,
      minWidth: 0,
      gap: 6,
    },
    heroTopMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    heroLiveKicker: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    heroBreathDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: palette.warm,
    },
    heroLiveKickerText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    heroPctText: {
      fontSize: 12,
      color: palette.muted,
    },
    heroBookTitle: {
      fontSize: 17,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 22,
    },
    heroChapterText: {
      fontSize: 13,
      lineHeight: 21,
      color: palette.muted,
    },
    heroProgressTrack: {
      height: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.06)',
      overflow: 'hidden',
      marginTop: 2,
    },
    heroActionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 4,
    },
    heroReadBtn: {
      minHeight: 44,
      minWidth: 76,
      maxWidth: 148,
      flex: 1,
      paddingHorizontal: 8,
      borderRadius: radius.pill,
      backgroundColor: pineSolid,
      alignItems: 'center',
      justifyContent: 'center',
      ...(Platform.OS === 'web'
        ? ({ boxShadow: isDark ? '0 4px 12px rgba(76,224,168,0.22)' : '0 4px 10px rgba(25,94,71,0.20)' } as unknown as ViewStyle)
        : {}),
    },
    heroReadBtnText: {
      fontSize: 13,
      fontWeight: '600',
      color: '#FFFFFF',
    },
    heroSpeakBtn: {
      minHeight: 44,
      minWidth: 74,
      maxWidth: 148,
      flex: 1,
      paddingHorizontal: 8,
      borderRadius: radius.pill,
      backgroundColor: '#B15327',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: 'linear-gradient(135deg, #C85F29, #AB4420)',
            boxShadow: '0 3px 10px rgba(238,120,66,0.24)',
          } as unknown as ViewStyle)
        : {}),
    },
    heroSpeakBtnText: {
      fontSize: 13,
      fontWeight: '600',
      color: '#FFFFFF',
    },

    // 轻排序条 + 去书城 ›
    shelfToolbarRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 2,
    },
    sortScrollFlex: {
      flex: 1,
      minWidth: 0,
    },
    sortPillRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 2,
    },
    sortPill: {
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: palette.glassPillBg,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    sortPillActive: {
      backgroundColor: pineSolid,
      borderColor: isDark ? palette.pineBorder : pineSolid,
    },
    sortPillText: {
      fontSize: 12,
      fontWeight: '500',
      color: palette.muted,
    },
    sortPillTextActive: {
      color: '#FFFFFF',
      fontWeight: '600',
    },
    goStoreCompactBtn: {
      minHeight: 34,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: palette.pineSoft,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.pineBorder,
      flexShrink: 0,
    },
    goStoreCompactText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    manageBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 10,
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      borderRadius: 16,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    manageBannerLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      flexShrink: 1,
    },
    manageBannerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    manageSelectAllBtn: {
      minHeight: 34,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    manageSelectAllBtnActive: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pine,
    },
    manageMiniCheck: {
      width: 14,
      height: 14,
      borderRadius: 7,
      borderWidth: 1.4,
      borderColor: palette.subtle,
      alignItems: 'center',
      justifyContent: 'center',
    },
    manageMiniCheckActive: {
      backgroundColor: pineSolid,
      borderColor: pineSolid,
    },
    manageSelectAllText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.ink,
    },
    manageSelectAllTextActive: {
      color: palette.pine,
    },
    manageSecondaryActionBtn: {
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    manageSecondaryActionText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.ink,
    },
    manageDangerActionBtn: {
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: '#C94433',
    },
    manageDangerActionText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    manageBannerText: {
      fontSize: 12,
      color: warmAccent,
      lineHeight: 17,
    },
    restoreHiddenBtn: {
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: solidSurface,
    },
    restoreHiddenText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },

    // 3B1 柔纸细檐搁板书架陈列
    shelfLedgeStack: {
      gap: 16,
      paddingTop: 4,
    },
    shelfLedgeGroup: {
      gap: 0,
    },
    shelfLedgeBooksRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 10,
      paddingHorizontal: 4,
    },
    shelfLedgeBookCell: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      paddingTop: 4,
    },
    paperLedgeBar: {
      height: 6,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.12)' : '#E5DCCB',
      marginTop: 0,
    },
    shelfLedgeLabelsRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingHorizontal: 4,
      paddingTop: 8,
    },
    shelfLedgeLabelCell: {
      flex: 1,
      minWidth: 0,
      alignItems: 'center',
      gap: 4,
    },
    shelfLabelMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      flexWrap: 'wrap',
    },
    coverTileOriginPill: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: radius.pill,
    },
    coverTileOriginPillBookSource: {
      backgroundColor: palette.pineSoft,
    },
    coverTileOriginPillPersonal: {
      backgroundColor: palette.warmSoft,
    },
    coverTileOriginPillBuiltin: {
      backgroundColor: palette.surfaceSubtle,
    },
    coverTileOriginText: {
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 15,
    },
    coverTileOriginTextBookSource: {
      color: palette.pine,
    },
    coverTileOriginTextPersonal: {
      color: warmAccent,
    },
    coverTileOriginTextBuiltin: {
      color: palette.muted,
    },
    coverTileTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 17,
      textAlign: 'center',
    },
    coverTileMeta: {
      fontSize: 12,
      color: palette.muted,
    },
    singleBookShelfHintCard: {
      backgroundColor: cardSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 16,
      paddingHorizontal: 14,
      paddingVertical: 12,
      ...glassShadow,
    },

    // 书架管理操作菜单样式
    bookActionSheetBody: {
      gap: 12,
    },
    bookActionPreviewRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 18,
      padding: 12,
    },
    bookActionCoverWrap: {
      width: 50,
      flexShrink: 0,
    },
    bookActionInfoCol: {
      flex: 1,
      minWidth: 0,
      gap: 4,
      alignItems: 'flex-start',
    },
    bookActionBadgeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    bookActionAuthor: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.ink,
    },
    bookActionProgress: {
      fontSize: 12,
      color: palette.pine,
      fontWeight: '600',
    },
    bookActionList: {
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 18,
      overflow: 'hidden',
    },
    bookActionRowBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      minHeight: 52,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    bookActionRowBorder: {
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
    },
    bookActionRowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    bookActionRowTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: palette.ink,
    },
    bookActionRowDanger: {
      fontSize: 14,
      fontWeight: '600',
      color: dangerColor,
    },
    bookActionRowSub: {
      fontSize: 12,
      color: palette.muted,
    },

    searchBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      borderRadius: radius.pill,
      paddingHorizontal: 14,
      paddingVertical: Platform.OS === 'web' ? 8 : 6,
    },
    searchInput: {
      flex: 1,
      minWidth: 0,
      fontSize: 13.5,
      color: palette.ink,
      paddingVertical: 0,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none' } as unknown as TextStyle)
        : {}),
    },
    clearBtn: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: palette.surfaceSubtle,
    },
    clearBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },

    // 精选讲解卡片网格
    bookListGrid: {
      gap: 12,
    },
    bookListGridTwoCol: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
    },
    bookCellFull: {
      width: '100%',
    },
    bookCellHalf: {
      width: '48.8%',
    },
    shelfBookCard: {
      backgroundColor: cardSurface,
      borderColor: palette.hairline,
      borderRadius: 18,
      padding: 14,
      ...glassShadow,
    },
    shelfBookRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    shelfBookBody: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    shelfBookTopMeta: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    shelfBookCat: {
      fontSize: 12,
      color: palette.muted,
      flex: 1,
    },
    shelfBookTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 15,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 21,
    },
    shelfBookAuthor: {
      fontSize: 12,
      color: palette.muted,
    },
    shelfProgressWrap: {
      marginTop: 4,
      gap: 4,
    },
    shelfProgressLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
    },
    masteryPctLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: warmAccent,
    },
    progressTrack: {
      height: 4.5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.06)',
      overflow: 'hidden',
    },
    progressFillGreen: {
      height: '100%',
      borderRadius: radius.pill,
      backgroundColor: palette.pine,
    },

    // 空状态
    emptyCard: {
      alignItems: 'center',
      backgroundColor: cardSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 22,
      paddingVertical: 28,
      paddingHorizontal: 18,
      gap: 8,
      ...glassShadow,
    },
    emptyIconBox: {
      width: 48,
      height: 48,
      borderRadius: 16,
      backgroundColor: palette.pineSoft,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 16.5,
      fontWeight: '700',
      color: palette.ink,
    },
    emptySub: {
      fontSize: 13,
      color: palette.muted,
      textAlign: 'center',
      lineHeight: 20,
      maxWidth: 320,
    },
    emptyActionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'center',
      gap: 8,
      marginTop: 6,
    },
    emptyBtnPad: {
      paddingHorizontal: 16,
    },

    // 笔记书签分段
    notesSummaryRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    notesSummaryPill: {
      flexGrow: 1,
      flexBasis: 64,
      backgroundColor: isDark ? palette.surfaceSubtle : '#EDF1EB',
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.hairline,
      borderRadius: 16,
      paddingVertical: 12,
      paddingHorizontal: 4,
      alignItems: 'center',
      gap: 4,
    },
    notesSummaryValue: { fontSize: 19, fontWeight: '700', color: palette.pine },
    notesSummaryWarm: { color: warmAccent },
    notesSummaryLabel: { fontSize: 12, fontWeight: '500', color: palette.muted, textAlign: 'center' },
    notesSelected: { backgroundColor: pineSolid, borderColor: palette.pineBorder },
    notesOn: { color: '#FFFFFF' },
    clearNoteView: { alignSelf: 'flex-end', minHeight: 40, justifyContent: 'center' },
    clearNoteText: { color: palette.pine, fontWeight: '600', fontSize: 13 },
    subSectionBlock: {
      gap: 8,
    },
    subSectionHead: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
      paddingHorizontal: 2,
    },
    subSectionTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 15,
      fontWeight: '700',
      color: palette.ink,
    },
    subSectionMeta: {
      fontSize: 12,
      color: palette.muted,
    },
    compactEmptyCard: {
      backgroundColor: cardSurface,
      borderColor: palette.hairline,
      borderRadius: 16,
      paddingVertical: 14,
      ...glassShadow,
    },
    compactEmptyText: {
      fontSize: 12.5,
      color: palette.muted,
      lineHeight: 19,
    },
    cardsStack: {
      gap: 10,
    },
    noteCard: {
      backgroundColor: cardSurface,
      borderColor: palette.hairline,
      borderRadius: 18,
      gap: 8,
      ...glassShadow,
    },
    noteHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    favSourceRow: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minWidth: 0,
    },
    noteBookMeta: {
      flex: 1,
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    noteTime: {
      fontSize: 12,
      color: palette.subtle,
      flexShrink: 0,
    },
    passageQuoteBox: {
      borderLeftWidth: 2,
      borderLeftColor: palette.pineBorder,
      paddingLeft: 10,
      paddingVertical: 2,
    },
    passageQuoteText: {
      fontFamily: DAWN_SERIF,
      fontSize: 13,
      color: palette.ink,
      lineHeight: 20,
    },
    noteBodyText: {
      fontSize: 12.5,
      color: palette.muted,
      lineHeight: 19,
    },
    noteActionsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    noteJumpBtn: {
      minHeight: 34,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: palette.pineSoft,
    },
    noteJumpBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    noteEditText: { fontSize: 12.5, color: palette.pine, fontWeight: '600' },
    noteDeleteBtn: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: radius.pill,
    },
    noteDeleteText: {
      fontSize: 12,
      color: palette.muted,
      fontWeight: '600',
    },

    listPaper: {
      backgroundColor: cardSurface,
      borderColor: palette.hairline,
      borderRadius: 18,
      overflow: 'hidden',
      ...glassShadow,
    },
    listRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 52,
      paddingHorizontal: 14,
      paddingVertical: 10,
      gap: 10,
    },
    listRowBorder: {
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
    },
    listRowMain: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      minWidth: 0,
    },
    listRowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    listRowTitle: {
      fontSize: 13,
      fontWeight: '600',
      color: palette.ink,
    },
    listRowSub: {
      fontSize: 12,
      color: palette.muted,
    },
    inlineRemoveBtn: {
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: radius.pill,
      backgroundColor: palette.surfaceSubtle,
    },
    inlineRemoveText: {
      fontSize: 12,
      color: palette.muted,
      fontWeight: '600',
    },

    // 精选讲解分段
    guidesSubBar: {
      flexDirection: 'row',
      gap: 8,
    },
    guidesSubPill: {
      flex: 1,
      minHeight: 40,
      justifyContent: 'center',
      paddingVertical: 8,
      paddingHorizontal: 10,
      borderRadius: radius.pill,
      backgroundColor: palette.glassPillBg,
      borderWidth: 1,
      borderColor: palette.hairline,
      alignItems: 'center',
    },
    guidesSubPillActive: {
      backgroundColor: pineSolid,
      borderColor: isDark ? palette.pineBorder : pineSolid,
    },
    guidesSubPillText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    guidesSubPillTextActive: {
      color: '#FFFFFF',
    },
    quickQuizBanner: {
      gap: 10,
      borderRadius: 20,
      ...glassShadow,
    },
    quickQuizBannerHead: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 8,
    },
    quickQuizBannerCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    quickQuizBannerKicker: {
      fontSize: 12,
      fontWeight: '600',
      color: warmAccent,
    },
    quickQuizBannerTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 15.5,
      fontWeight: '700',
      color: palette.ink,
    },
    shuffleMiniBtn: {
      minHeight: 34,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: palette.glassPillBg,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.hairline,
    },
    shuffleMiniText: {
      fontSize: 12,
      fontWeight: '600',
      color: warmAccent,
    },
    quickQuizBannerActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    bannerBtn: {
      paddingHorizontal: 14,
    },
    guideEntryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 56,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 10,
    },
    guideEntryNum: {
      fontFamily: DAWN_SERIF,
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.subtle,
      width: 24,
    },
    guideEntryCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    guideEntryMeta: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
    },
    guideEntryDim: {
      fontSize: 12,
      color: palette.muted,
    },
    completedText: {
      color: palette.pine,
      fontWeight: '600',
    },
    guideEntryTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 14.5,
      fontWeight: '700',
      color: palette.ink,
    },
    guideEntrySub: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },

    // 本地导入弹窗
    modalFooterRow: {
      flexDirection: 'row',
      gap: 8,
    },
    modalCancelBtn: {
      flex: 1,
    },
    modalConfirmBtn: {
      flex: 1.5,
    },
    importFormStack: {
      gap: 12,
    },
    importModeRow: {
      flexDirection: 'row',
      gap: 6,
      padding: 4,
      borderRadius: radius.pill,
      backgroundColor: palette.surfaceSubtle,
    },
    importModeChip: {
      flex: 1,
      minHeight: 38,
      justifyContent: 'center',
      paddingVertical: 7,
      paddingHorizontal: 10,
      borderRadius: radius.pill,
      alignItems: 'center',
    },
    importModeChipActive: {
      backgroundColor: isDark ? palette.surfaceElevated : '#FFFFFF',
      ...(Platform.OS === 'web'
        ? ({ boxShadow: isDark ? '0 2px 10px rgba(0,0,0,0.35)' : '0 2px 8px rgba(0,0,0,0.08)' } as unknown as ViewStyle)
        : {}),
    },
    importModeText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    importModeTextActive: {
      color: palette.pine,
    },
    uploadBox: {
      gap: 8,
    },
    pickedMetaText: {
      fontSize: 12,
      color: palette.pine,
    },
    formField: {
      gap: 6,
    },
    formLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    textInput: {
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: solidSurface,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13.5,
      color: palette.ink,
      ...(Platform.OS === 'web'
        ? ({ outlineStyle: 'none' } as unknown as TextStyle)
        : {}),
    },
    textArea: {
      minHeight: 112,
    },
    coverPaletteRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    colorSwatch: {
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: solidSurface,
    },
    colorSwatchActive: {
      borderColor: palette.pine,
      backgroundColor: palette.pineSoft,
    },
    colorCircle: {
      width: 16,
      height: 16,
      borderRadius: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    colorLabel: {
      fontSize: 12,
      color: palette.ink,
    },
    dimChipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    dimChip: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: solidSurface,
    },
    dimChipActive: {
      backgroundColor: pineSolid,
      borderColor: isDark ? palette.pineBorder : pineSolid,
    },
    dimChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    dimChipTextActive: {
      color: '#FFFFFF',
    },
    toggleSub: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    amberAlertBox: {
      backgroundColor: isDark ? palette.warmSoft : colors.status.warningSoft,
      borderWidth: 1,
      borderColor: isDark ? palette.warmBorder : '#EBC89A',
      borderRadius: 14,
      padding: 12,
      gap: 4,
    },
    amberAlertTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: isDark ? palette.warm : '#8D490E',
    },
    amberAlertText: {
      fontSize: 12,
      color: isDark ? palette.ink : '#7E4B18',
      lineHeight: 18,
    },

    // 预览页
    previewWrap: {
      gap: 10,
    },
    previewBookHero: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 16,
      padding: 12,
    },
    previewBookInfo: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    previewBookTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 15.5,
      fontWeight: '700',
      color: palette.ink,
    },
    previewBookAuthor: {
      fontSize: 12,
      color: palette.muted,
    },
    previewStatsBadge: {
      alignSelf: 'flex-start',
      backgroundColor: palette.pineSoft,
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: radius.pill,
    },
    previewStatsBadgeText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    previewModeCard: {
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 16,
      padding: 12,
      gap: 8,
    },
    previewModeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    previewModeChip: {
      flex: 1,
      minWidth: 110,
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: radius.pill,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: palette.canvas,
      alignItems: 'center',
    },
    previewModeChipGreen: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pine,
    },
    previewModeChipWarm: {
      backgroundColor: palette.warmSoft,
      borderColor: palette.warm,
    },
    previewModeText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    previewModeTextGreen: {
      color: palette.pine,
    },
    previewModeTextWarm: {
      color: warmAccent,
    },
    aiEstimateMeta: {
      fontSize: 13,
      color: palette.muted,
      lineHeight: 20,
    },
    previewLoadingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    previewLoadingText: {
      fontSize: 12,
      color: palette.muted,
    },
    dupBox: {
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 14,
      padding: 12,
      gap: 6,
    },
    dupTitle: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.ink,
    },
    dupSwitchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    dupLabel: {
      fontSize: 12.5,
      color: palette.muted,
    },
    chapterPreviewList: {
      gap: 6,
    },
    chapterPreviewItem: {
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    chapterPreviewHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    chapterPreviewIdx: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    chapterPreviewName: {
      flex: 1,
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.ink,
    },
    chapterMoreHint: {
      fontSize: 12,
      color: palette.muted,
      textAlign: 'center',
      marginTop: 4,
    },
    importSuccessWrap: {
      alignItems: 'center',
      paddingVertical: 14,
      gap: 10,
    },
    importSuccessTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 17,
      fontWeight: '700',
      color: palette.ink,
      textAlign: 'center',
    },
    importSuccessMeta: {
      fontSize: 12.5,
      color: palette.muted,
      textAlign: 'center',
    },
  });
}
