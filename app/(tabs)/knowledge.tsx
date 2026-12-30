import { ReadingNoteEditor } from '../../src/components/ReadingNoteEditor';
import {
  HIGHLIGHT_COLORS,
} from '../../src/components/reader/readerVisualPrefs';
import Svg, { Path } from 'react-native-svg';
import { ReviewSchedule } from '../../src/components/ReviewSchedule';
import { buildReviewSchedule } from '../../src/domain/knowledgeEngine';
import { shelfReadingStatus } from '../../src/domain/readingAnchor';
import { favoriteSourceName, localMatcher, shelfSectionLookup } from '../../src/application/librarySearch';
import { NoteRows } from '../../src/components/knowledge/NoteRows';
import { ImportDirectory } from '../../src/components/knowledge/ImportDirectory';
import { chapterDisposition, importChapters } from '../../src/application/importDirectory';
import { matchingEdition, selectImportSections } from '../../src/application/importSelection';
import { copyTextToClipboard } from '../../src/platform/clipboard';
import { suggestJacketColor } from '../../src/content/jacketLayout';
import { ShelfCoverEditor } from '../../src/components/ShelfCoverEditor';
import { ShelfStart } from '../../src/components/ShelfStart';
import { useCoverTransition } from '../../src/components/useCoverTransition';
import { PersonalJacket } from '../../src/components/PersonalJacket';
import {
  isComicBook,
  loadShelfComicPositions,
  resolveComicImageUrlForWeb,
  subscribeComicPageProgress,
} from '../../src/components/reader/comicManifest';
import type { OnlineComicProgressPayload } from '../../src/components/reader/OnlineComicReader';
import { ComicPosterCover } from '../../src/components/store/ComicPosterCard';
import { VideoPosterCover } from '../../src/components/video/VideoPosterCard';
import { warmVideoPlaybackTarget } from '../../src/components/video/videoPlaybackWarmup';
import type {
  VideoSeriesPrefsPatch,
  VideoWatchProgressPayload,
} from '../../src/components/video/VideoDetailSheet';

const LazyOnlineComicReader = React.lazy(() =>
  import('../../src/components/reader/OnlineComicReader').then((m) => ({
    default: m.OnlineComicReader,
  }))
);
import {
  LazyShortDramaPlayerSheet,
  LazyVideoDetailSheet,
  preloadDramaPlayer,
  preloadVideoPlayer,
} from '../../src/components/video/PlaybackSheets';
import { isVideoCatalogSnapshotStale, loadVideoCatalogSnapshot } from '../../src/infrastructure/video/videoCatalogCache';
import {
  buildFollowedComicEntries,
  resolveBookItemFromComicRecord,
  type FollowedComicEntry,
} from '../../src/application/followedComics';
import {
  buildFollowedMediaEntries,
  resolveVideoItemFromFavorite,
  type FollowedMediaEntry,
} from '../../src/application/followedMedia';
import {
  buildDramaSearchCatalogUrl,
  getVideoSourceAccess,
} from '../../src/application/videoSourceAccess';
import {
  loadComicWatchHistory,
  saveComicWatchRecord,
  toggleComicFollow,
  type ComicWatchRecord,
} from '../../src/infrastructure/bookSource/comicWatchHistory';
import {
  loadMediaFavorites,
  removeMediaFavorite,
  type MediaFavoriteKind,
  type MediaFavoriteRecord,
} from '../../src/infrastructure/video/dramaFavorites';
import { fetchVideoSourceCatalog } from '../../src/infrastructure/video/m3uPlaylistClient';
import type { MacCmsVideo } from '../../src/infrastructure/video/macCmsClient';
import {
  loadVideoWatchHistory,
  saveVideoWatchRecord,
  updateVideoSeriesPrefs,
  type VideoWatchRecord,
} from '../../src/infrastructure/video/videoWatchHistory';
import { getSourceDisplayName } from '../../src/content/curatedBookSources';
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
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import type { PreviewDocumentImportResult } from '../../src/application';
import {
  BOOK_COVER_PALETTE,
  Badge,
  BookCover,
  BookIcon,
  BookRibbonMark,
  BookmarkIcon,
  CheckIcon,
  ChevronIcon,
  CopyIcon,
  GhostButton,
  LockIcon,
  MicIcon,
  PlusIcon,
  PrimaryButton,
  ScreenShell,
  SearchIcon,
  SecondaryButton,
  SheetModal,
  SparkIcon,
  useReduceMotion,
  useResponsiveLayout,
  useTabContentInset,
} from '../../src/components';
import {
  PracticeStudioView,
} from '../../src/components/knowledge/PracticeStudioView';
import {
  SCENARIOS,
} from '../../src/content/scenarios';
import {
  DIMENSION_META,
  type BookSourceBookItem,
  type Dimension,
  type KnowledgeItem,
} from '../../src/domain/types';
import { pickDocument } from '../../src/platform/filePicker';
import { BOOK_TEXT_ENCODINGS, type BookTextEncoding } from '../../src/infrastructure/documents/bookTextEncoding';
import {
  LIBRARY_TOPICS,
  resolveFirstQuizQuestionMeta,
  useAppStore,
  type BookPrivacyScope,
  type EnhancedBookShelfItem,
} from '../../src/state/useAppStore';
import { colors, dawnPalette, pageGlow, radius, resolveTouchHitSlop, typography, type AppSurfacePalette } from '../../src/theme/tokens';
import { tint } from '../../src/theme/presets';
import { useAppTheme } from '../../src/components/useAppTheme';
import { DownloadShortcut, OfflineWorkShortcut } from '../../src/components/downloads/DownloadShortcut';
import { OfflineViewer, type OfflineSelection } from '../../src/components/downloads/OfflineViewer';
import { mediaDownloads } from '../../src/infrastructure/offline/queue';
import { prepareBrowserShell } from '../../src/infrastructure/offline/browserShell';
import { BrowserShellNotice } from '../../src/components/downloads/BrowserShellNotice';
import type { WorkIdentity } from '../../src/infrastructure/offline/model';
import { SwitchControl } from '../../src/components/SwitchIndicator';
import { useIndicatorTrack, useSlidingIndicator } from '../../src/components/useSlidingIndicator';

// 3B1 墨韵书房 Pro（Study Gallery Pro）字体与静态书封兼容常量
const PAPER_CANVAS = dawnPalette.canvas;
const INK_GREEN = dawnPalette.pine;
const DAWN_SERIF = Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;

const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};

const DAWN_SHELF_CSS_ID = 'lumitalk-dawn-shelf-plan-a-css';
const DAWN_NOTES_CSS_ID = 'lumitalk-dawn-notes-plan-a-css';

function NoteEditGlyph({ color, size = 12.5 }: { color: string; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M15.232 5.232l3.536 3.536M4 20h4.243a1.5 1.5 0 0 0 1.06-.44L19.485 9.379a1.8 1.8 0 0 0 0-2.546l-2.318-2.318a1.8 1.8 0 0 0-2.546 0L4.44 14.697a1.5 1.5 0 0 0-.44 1.06V20z"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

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
  if (!doc.getElementById(DAWN_SHELF_CSS_ID)) {
    const styleEl = doc.createElement('style');
    styleEl.id = DAWN_SHELF_CSS_ID;
    styleEl.textContent = `
@keyframes dawn3b1DotBreath {
  0%, 100% { transform: scale(1); opacity: 0.96; }
  50% { transform: scale(1.38); opacity: 0.45; }
}
@keyframes dawn3b1HeroIn {
  0% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.975); }
  65% { opacity: 1; transform: translate3d(0, -1.5px, 0) scale(1.004); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes dawn3b1HeroSheen {
  0% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  16% { opacity: 0.44; }
  40% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
@keyframes dawn3b1Wiggle {
  0%, 100% { transform: rotate(0); }
  26% { transform: rotate(-1.35deg); }
  72% { transform: rotate(1.35deg); }
}
@keyframes dawn3b1CardRise {
  0% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.955); }
  70% { opacity: 1; transform: translate3d(0, -1px, 0) scale(1.005); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes dawn3b1TabSwap {
  from { opacity: 0; transform: translate3d(0, 8px, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes dawn3b1PillPop {
  0% { transform: scale(0.92); }
  58% { transform: scale(1.055); }
  100% { transform: scale(1); }
}
@keyframes dawn3b1ProgShimmer {
  0% { background-position: -160% 0; }
  100% { background-position: 160% 0; }
}
[data-dawn3b1-dot="1"] {
  animation: dawn3b1DotBreath 2.5s ease-in-out infinite;
}
[data-dawn3b1-hero="1"] {
  animation: dawn3b1HeroIn 0.42s cubic-bezier(0.22, 1.15, 0.36, 1) both;
  transition: transform 0.28s cubic-bezier(0.22, 1.15, 0.36, 1), box-shadow 0.28s ease;
}
[data-dawn3b1-hero="1"]:hover {
  transform: translateY(-2px);
}
[data-dawn3b1-sheen="1"] {
  animation: dawn3b1HeroSheen 6.6s ease-in-out infinite;
}
[data-dawn3b1-wiggle="1"] {
  animation: dawn3b1Wiggle 0.41s ease-in-out 1;
}
[data-dawn3b1-stagger="1"] {
  animation: dawn3b1CardRise 0.42s cubic-bezier(0.22, 1.14, 0.36, 1) both;
}
[data-dawn3b1-tab-body="1"] {
  animation: dawn3b1TabSwap 0.26s cubic-bezier(0.22, 1, 0.36, 1) both;
}
[data-dawn3b1-pill="active"] {
  animation: dawn3b1PillPop 0.24s cubic-bezier(0.22, 1.35, 0.36, 1);
}
[data-dawn3b1-prog="1"] {
  background-image: linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.34) 50%, rgba(255,255,255,0) 100%);
  background-size: 200% 100%;
  animation: dawn3b1ProgShimmer 2.8s ease-in-out infinite;
  transition: width 0.45s cubic-bezier(0.22, 1, 0.36, 1);
}
[data-dawn3b1-cta="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.16s ease, box-shadow 0.22s ease, background-color 0.18s ease;
}
[data-dawn3b1-cta="1"]:hover {
  transform: translateY(-1px);
  filter: brightness(1.04);
}
[data-dawn3b1-cta="1"]:active {
  transform: scale(0.955);
}
[data-dawn3b1-slot="1"] {
  transition: transform 0.24s cubic-bezier(0.22, 1.28, 0.36, 1), border-color 0.2s ease, background-color 0.2s ease, box-shadow 0.24s ease;
}
[data-dawn3b1-slot="1"]:hover {
  transform: translateY(-4px);
}
[data-dawn3b1-slot="1"]:hover [data-dawn3b1-slot-icon="1"] {
  transform: scale(1.14);
}
[data-dawn3b1-slot-icon="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.36, 0.36, 1);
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
@keyframes practiceHeroSwap {
  0% { opacity: 0.25; transform: translateY(8px) scale(0.985); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes practiceCardEnter {
  0% { opacity: 0; transform: translateY(10px) scale(0.985); }
  100% { opacity: 1; transform: translateY(0) scale(1); }
}
@keyframes practiceCtaSheen {
  0%, 72% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
  82% { opacity: 0.44; }
  100% { transform: translateX(220%) skewX(-18deg); opacity: 0; }
}
[data-practice-hero-swap="1"] {
  animation: practiceHeroSwap 0.32s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
[data-practice-card-enter="1"] {
  animation: practiceCardEnter 0.30s cubic-bezier(0.22, 1.18, 0.36, 1) both;
}
[data-practice-card="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.24, 0.36, 1), box-shadow 0.22s ease, border-color 0.22s ease;
}
[data-practice-card="1"]:hover {
  transform: translateY(-2px);
}
[data-practice-chevron="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.28, 0.36, 1);
}
[data-practice-card="1"]:hover [data-practice-chevron="1"] {
  transform: translateX(2.5px);
}
[data-practice-cta="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.32, 0.36, 1), box-shadow 0.2s ease, opacity 0.2s ease;
}
[data-practice-cta="1"]:hover {
  transform: translateY(-1px) scale(1.015);
}
[data-practice-cta="1"]:active {
  transform: scale(0.96);
}
[data-practice-shimmer="1"] {
  position: relative;
  overflow: hidden;
}
[data-practice-shimmer="1"]::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 44%;
  pointer-events: none;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.52), transparent);
  animation: practiceCtaSheen 4.4s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-dawn3b1-dot="1"],
  [data-dawn3b1-hero="1"],
  [data-dawn3b1-sheen="1"],
  [data-dawn3b1-wiggle="1"],
  [data-dawn3b1-stagger="1"],
  [data-dawn3b1-tab-body="1"],
  [data-dawn3b1-pill="active"],
  [data-dawn3b1-prog="1"],
  [data-practice-hero-swap="1"],
  [data-practice-card-enter="1"],
  [data-practice-shimmer="1"]::after {
    animation: none !important;
  }
  [data-dawn3b1-hero="1"],
  [data-dawn3b1-cta="1"],
  [data-dawn3b1-slot="1"],
  [data-dawn3b1-slot-icon="1"],
  [data-practice-card="1"],
  [data-practice-chevron="1"],
  [data-practice-cta="1"] {
    transition: none !important;
  }
}
`;
    doc.head.appendChild(styleEl);
  }
  if (!doc.getElementById(DAWN_NOTES_CSS_ID)) {
    const notesStyleEl = doc.createElement('style');
    notesStyleEl.id = DAWN_NOTES_CSS_ID;
    notesStyleEl.textContent = `
@keyframes ltNotesChipSpring {
  0% { transform: scale(0.92); }
  58% { transform: scale(1.055); }
  100% { transform: scale(1); }
}
@keyframes ltNotesViewSwap {
  0% { opacity: 0; transform: translate3d(0, 9px, 0); }
  100% { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ltNotesCardCascade {
  0% { opacity: 0; transform: translate3d(0, 14px, 0) scale(0.972); }
  68% { opacity: 1; transform: translate3d(0, -1.5px, 0) scale(1.004); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes ltNotesDotGlow {
  0%, 100% { transform: scale(1); opacity: 0.96; }
  50% { transform: scale(1.32); opacity: 0.62; }
}
@keyframes ltNotesUpdatedPulse {
  0% { transform: scale(0.985); filter: brightness(1.08); }
  45% { transform: scale(1.014); filter: brightness(1.04); }
  100% { transform: scale(1); filter: brightness(1); }
}
[data-notes-chip-btn="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.22s ease, color 0.18s ease;
}
[data-notes-chip-btn="1"]:hover {
  transform: translateY(-1px);
}
[data-notes-chip-btn="1"]:active {
  transform: scale(0.955);
}
[data-notes-chip="active"] {
  animation: ltNotesChipSpring 0.26s cubic-bezier(0.22, 1.35, 0.36, 1);
}
[data-notes-view="1"] {
  animation: ltNotesViewSwap 0.28s cubic-bezier(0.22, 1.12, 0.36, 1) both;
}
[data-notes-card-enter="1"] {
  animation: ltNotesCardCascade 0.38s cubic-bezier(0.22, 1.15, 0.36, 1) both;
}
[data-notes-card="1"] {
  transition: transform 0.24s cubic-bezier(0.22, 1.24, 0.36, 1), box-shadow 0.24s ease, border-color 0.22s ease;
}
[data-notes-card="1"]:hover {
  transform: translateY(-2.5px);
}
[data-notes-card="1"]:hover [data-notes-quote-bar="1"] {
  filter: brightness(1.16);
  transform: scaleY(1.03);
}
[data-notes-quote-bar="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.24, 0.36, 1), filter 0.22s ease;
}
[data-notes-dot="1"] {
  animation: ltNotesDotGlow 2.8s ease-in-out infinite;
}
[data-notes-updated="1"] {
  animation: ltNotesUpdatedPulse 0.56s cubic-bezier(0.22, 1.28, 0.36, 1) !important;
}
[data-notes-jump="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), filter 0.16s ease, background-color 0.18s ease;
}
[data-notes-jump="1"]:hover {
  transform: translateY(-1px);
  filter: brightness(1.04);
}
[data-notes-jump="1"]:active {
  transform: scale(0.955);
}
[data-notes-arrow="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.32, 0.36, 1);
}
[data-notes-jump="1"]:hover [data-notes-arrow="1"] {
  transform: translateX(3px);
}
[data-notes-edit="1"] {
  transition: transform 0.18s cubic-bezier(0.22, 1.35, 0.36, 1), background-color 0.18s ease;
}
[data-notes-edit="1"]:hover {
  transform: translateY(-1px);
}
[data-notes-edit="1"]:active {
  transform: scale(0.95);
}
[data-notes-pencil="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.35, 0.36, 1);
}
[data-notes-edit="1"]:hover [data-notes-pencil="1"] {
  transform: rotate(-10deg) scale(1.1);
}
[data-notes-quote-press="1"] {
  transition: transform 0.2s cubic-bezier(0.22, 1.24, 0.36, 1), filter 0.18s ease;
}
[data-notes-quote-press="1"]:hover {
  filter: brightness(0.985);
}
[data-notes-quote-press="1"]:active {
  transform: scale(0.988);
}
[data-notes-bm-row="1"] {
  transition: background-color 0.18s ease, transform 0.18s cubic-bezier(0.22, 1.24, 0.36, 1);
}
[data-notes-bm-badge="1"] {
  transition: transform 0.22s cubic-bezier(0.22, 1.35, 0.36, 1);
}
[data-notes-bm-row="1"]:hover [data-notes-bm-badge="1"] {
  transform: scale(1.08) rotate(-4deg);
}
[data-notes-remove="1"] {
  transition: transform 0.16s cubic-bezier(0.22, 1.35, 0.36, 1), background-color 0.18s ease, color 0.18s ease;
}
[data-notes-remove="1"]:hover {
  transform: translateY(-0.5px);
}
[data-notes-remove="1"]:active {
  transform: scale(0.94);
}
@media (prefers-reduced-motion: reduce) {
  [data-notes-chip="active"],
  [data-notes-view="1"],
  [data-notes-card-enter="1"],
  [data-notes-dot="1"],
  [data-notes-updated="1"] {
    animation: none !important;
  }
  [data-notes-chip-btn="1"],
  [data-notes-card="1"],
  [data-notes-quote-bar="1"],
  [data-notes-jump="1"],
  [data-notes-arrow="1"],
  [data-notes-edit="1"],
  [data-notes-pencil="1"],
  [data-notes-quote-press="1"],
  [data-notes-bm-row="1"],
  [data-notes-bm-badge="1"],
  [data-notes-remove="1"] {
    transition: none !important;
  }
}
`;
    doc.head.appendChild(notesStyleEl);
  }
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
  progressLabel?: string;
  angled?: boolean;
  showRibbon?: boolean;
  showSeatShadow?: boolean;
  manageBadge?: boolean;
  selected?: boolean;
  localOnlyBadge?: boolean;
}

const Study3DBookCover = React.memo(function Study3DBookCover({
  width,
  height,
  coverUri,
  coverColor,
  coverAccent = '#F3D9A6',
  title,
  progressLabel,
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
            <PersonalJacket title={title} color={coverColor} accent={coverAccent} imprint={progressLabel} />
          ) : null}

          {showRealImage && Platform.OS === 'web' ? (
            <img
              key={normalizedUri}
              src={normalizedUri}
              alt=""
              loading="lazy"
              decoding="async"
              fetchPriority="low"
              onLoad={onLoad}
              onError={handleImageError}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                opacity: imageLoaded ? 1 : 0,
                transition: 'opacity 140ms ease',
              }}
            />
          ) : showRealImage ? (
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
          <View pointerEvents="none" style={studyBookStyles.studyBookRibbon}>
            <BookRibbonMark width={5} height={10} />
          </View>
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
});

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

function persistHiddenShelfBookIds(ids: readonly string[]): boolean {
  memoryHiddenShelfBookIds = [...ids];
  try {
    const ls = getHiddenShelfStorage();
    if (!ls) return false;
    if (ids.length === 0) ls.removeItem(HIDDEN_SHELF_BOOKS_STORAGE_KEY);
    else ls.setItem(HIDDEN_SHELF_BOOKS_STORAGE_KEY, JSON.stringify(ids));
    return true;
  } catch {
    return false;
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
  textEncoding?: BookTextEncoding;
}

interface ImportedBookSuccessInfo {
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  bookCoverColor: string;
  bookCoverAccent: string;
  bookCoverUri?: string | null;
  categoryLabel: string;
  savedChapters: number;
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
  const { isWide, isCompact, width, height } = useResponsiveLayout();
  const horizontalImportSummary = width >= 440 && height < 500;
  const tabInset = useTabContentInset(isWide);
  const { isDark: isObsidianTheme, palette: activePalette } = useAppTheme();
  const styles = useMemo(() => createStyles(activePalette, isObsidianTheme), [activePalette, isObsidianTheme]);
  const shelfColumns = width >= 1120 ? 5 : width >= 760 ? 4 : 3;

  useEffect(() => {
    ensureWebDawnShelfCss();
  }, []);

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const todayDate = useAppStore((s) => s.todayDate);

  const bookShelf = useAppStore((s) => s.bookShelf);
  const savedBookSources = useAppStore((s) => s.bookSources);
  const bookSources = useMemo(
    () =>
      savedBookSources.map((source) => {
        const name = getSourceDisplayName(source);
        return name === source.name ? source : { ...source, name };
      }),
    [savedBookSources]
  );
  const bookSourceCatalogs = useAppStore((s) => s.bookSourceCatalogs);
  const loadBookSources = useAppStore((s) => s.loadBookSources);
  const readingProgressByBook = useAppStore((s) => s.readingProgressByBook);
  const readingNotes = useAppStore((s) => s.readingNotes);
  const favoriteReplies = useAppStore((s) => s.favoriteReplies);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const dailyStudyQueue = useAppStore((s) => s.dailyStudyQueue);
  const curriculumProgress = useAppStore((s) => s.curriculumProgress);

  const [editingNote, setEditingNote] = useState<(typeof readingNotes)[number] | null>(null);
  const [recentlyUpdatedNoteId, setRecentlyUpdatedNoteId] = useState<string | null>(null);
  const noteUpdatedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notesFilterAnim = useRef(new Animated.Value(1)).current;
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
  const [noteSearch, setNoteSearch] = useState('');
  const [shelfSort, setShelfSort] = useState<ShelfSortKey>('recent');
  const [shelfManageMode, setShelfManageMode] = useState(false);
  const [selectedManageBookIds, setSelectedManageBookIds] = useState<string[]>([]);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [batchDeleteNotes, setBatchDeleteNotes] = useState(true);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [hiddenBookIds, setHiddenBookIds] = useState<string[]>(() =>
    loadHiddenShelfBookIds()
  );
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const syncVisibility = (event: StorageEvent) => {
      if (event.key !== HIDDEN_SHELF_BOOKS_STORAGE_KEY && event.key !== null) return;
      if (event.storageArea && event.storageArea !== getHiddenShelfStorage()) return;
      setHiddenBookIds(loadHiddenShelfBookIds());
      setBatchDeleteOpen(false);
    };
    window.addEventListener('storage', syncVisibility);
    return () => window.removeEventListener('storage', syncVisibility);
  }, []);
  const applyShelfVisibility = (next: string[]) => {
    setHiddenBookIds(next);
    if (persistHiddenShelfBookIds(next)) return true;
    showToast('未能保存书架显示设置，重新打开后可能会恢复原状。', 'warning');
    return false;
  };
  const [actionMenuBook, setActionMenuBook] =
    useState<EnhancedBookShelfItem | null>(null);
  const [comicWatchHistory, setComicWatchHistory] = useState<ComicWatchRecord[]>(() =>
    loadComicWatchHistory()
  );
  const [mediaFavorites, setMediaFavorites] = useState<MediaFavoriteRecord[]>(() =>
    loadMediaFavorites()
  );
  const [videoWatchHistory, setVideoWatchHistory] = useState<VideoWatchRecord[]>(() =>
    loadVideoWatchHistory()
  );
  const [mediaShelfFilter, setMediaShelfFilter] = useState<'all' | MediaFavoriteKind>('all');
  const [openingShelfMediaKey, setOpeningShelfMediaKey] = useState<string | null>(null);
  const [shelfMediaSession, setShelfMediaSession] = useState<{
    video: MacCmsVideo;
    sourceId: string;
    sourceName: string;
    kind: MediaFavoriteKind;
  } | null>(null);
  const shelfMediaAbortRef = useRef<AbortController | null>(null);
  const cancelShelfLookup = React.useCallback(() => {
    if (!shelfMediaAbortRef.current) return;
    shelfMediaAbortRef.current.abort();
    shelfMediaAbortRef.current = null;
    setOpeningShelfMediaKey(null);
  }, []);
  const [onlineComicSession, setOnlineComicSession] = useState<{
    book: BookSourceBookItem;
    sourceId: string;
    initialChapterIndex: number;
    initialChapterId?: string;
    initialPageIndex: number;
  } | null>(null);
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
  const [encodingOpen, setEncodingOpen] = useState(false);
  const customTitle = useRef(false);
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
  const previewJob = useRef<AbortController | null>(null);
  const reopenAfterSettings = useRef(false);
  const focusSyncSignatureRef = useRef({
    comic: '',
    favs: '',
    video: '',
  });
  useFocusEffect(React.useCallback(() => {
    const nextComic = loadComicWatchHistory();
    const comicSig = nextComic.map((r) => `${r.key}:${r.updatedAt}:${r.followed ? 1 : 0}:${r.chapterIndex}:${r.pageIndex}`).join('|');
    if (comicSig !== focusSyncSignatureRef.current.comic) {
      focusSyncSignatureRef.current.comic = comicSig;
      setComicWatchHistory(nextComic);
    }
    const nextFavs = loadMediaFavorites();
    const favSig = nextFavs.map((f) => `${f.key}:${f.updatedAt}`).join('|');
    if (favSig !== focusSyncSignatureRef.current.favs) {
      focusSyncSignatureRef.current.favs = favSig;
      setMediaFavorites(nextFavs);
    }
    const nextVideo = loadVideoWatchHistory();
    const videoSig = nextVideo.map((v) => `${v.key}:${v.updatedAt}:${v.episodeIndex}:${Math.round(v.positionSec)}`).join('|');
    if (videoSig !== focusSyncSignatureRef.current.video) {
      focusSyncSignatureRef.current.video = videoSig;
      setVideoWatchHistory(nextVideo);
    }
    if (savedBookSources.length === 0) {
      void loadBookSources();
    }
    if (reopenAfterSettings.current) {
      reopenAfterSettings.current = false;
      setImportOpen(true);
    }
    return () => {
      importJob.current?.abort();
      previewJob.current?.abort();
      cancelShelfLookup();
    };
  }, [savedBookSources.length, loadBookSources, cancelShelfLookup]));

  useEffect(() => {
    if (reduceMotion) {
      notesFilterAnim.setValue(1);
      return;
    }
    notesFilterAnim.setValue(0);
    Animated.timing(notesFilterAnim, {
      toValue: 1,
      duration: 240,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [noteView, reduceMotion, notesFilterAnim]);

  useEffect(
    () => () => {
      if (noteUpdatedTimerRef.current) {
        clearTimeout(noteUpdatedTimerRef.current);
      }
    },
    []
  );
  const [localOnlyLockedByRisk, setLocalOnlyLockedByRisk] = useState(false);
  const [pickingFile, setPickingFile] = useState(false);
  const [previewStatus, setPreviewStatus] = useState('');
  const previewing = Boolean(previewStatus);
  const [committing, setCommitting] = useState(false);
  const [importPreview, setImportPreview] =
    useState<PreviewDocumentImportResult | null>(null);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [importedSuccess, setImportedSuccess] =
    useState<ImportedBookSuccessInfo | null>(null);
  const importScrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const importStep = importedSuccess ? 'done' : directoryOpen ? 'directory' : importPreview ? 'preview' : importSourceMode;
  useEffect(() => {
    if (importOpen) importScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [importOpen, importStep]);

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
  useEffect(() => {
    if (allUserBooks.length) prepareBrowserShell();
  }, [allUserBooks.length]);

  const importCoverColor = useMemo(() =>
    manualColor ?? suggestJacketColor(allUserBooks.filter(book => !hiddenBookIdSet.has(book.id)), BOOK_COVER_PALETTE),
    [manualColor, allUserBooks, hiddenBookIdSet]
  );

  const hiddenUserBooksCount = useMemo(
    () => allUserBooks.filter((b) => hiddenBookIdSet.has(b.id)).length,
    [allUserBooks, hiddenBookIdSet]
  );

  // 跨漫源在线追漫列表（与书城/阅读器右上角「+ 追漫」实时共用同一本机持久化记录）
  const followedComicEntries = useMemo<FollowedComicEntry[]>(
    () =>
      buildFollowedComicEntries({
        records: comicWatchHistory,
        sources: bookSources,
        query: shelfSearch,
      }),
    [comicWatchHistory, bookSources, shelfSearch]
  );

  const totalFollowedComicsCount = useMemo(
    () => comicWatchHistory.filter((rec) => rec.followed).length,
    [comicWatchHistory]
  );

  // 跨源在线追剧 & 影视收藏列表（与短剧播放器「追剧」、影视详情页「收藏」实时同步）
  const followedMediaEntries = useMemo<FollowedMediaEntry[]>(
    () =>
      buildFollowedMediaEntries({
        favorites: mediaFavorites,
        watchRecords: videoWatchHistory,
        sources: bookSources,
        query: shelfSearch,
      }),
    [mediaFavorites, videoWatchHistory, bookSources, shelfSearch]
  );

  const followedDramaCount = useMemo(
    () => followedMediaEntries.filter((e) => e.kind === 'drama').length,
    [followedMediaEntries]
  );
  const followedVideoCount = useMemo(
    () => followedMediaEntries.filter((e) => e.kind === 'video').length,
    [followedMediaEntries]
  );
  const effectiveMediaShelfFilter: 'all' | MediaFavoriteKind =
    followedDramaCount > 0 && followedVideoCount > 0 ? mediaShelfFilter : 'all';
  const displayedFollowedMediaEntries = useMemo(
    () =>
      effectiveMediaShelfFilter === 'all'
        ? followedMediaEntries
        : followedMediaEntries.filter((e) => e.kind === effectiveMediaShelfFilter),
    [followedMediaEntries, effectiveMediaShelfFilter]
  );
  const totalFollowedMediaCount = mediaFavorites.length;

  useEffect(() => {
    if (mainTab !== 'shelf') {
      cancelShelfLookup();
      return;
    }
    if (followedDramaCount > 0 && effectiveMediaShelfFilter !== 'video') void preloadDramaPlayer().catch(() => {});
    if (followedVideoCount > 0 && effectiveMediaShelfFilter !== 'drama') void preloadVideoPlayer().catch(() => {});
  }, [mainTab, followedDramaCount, followedVideoCount, effectiveMediaShelfFilter, cancelShelfLookup]);

  const [localSelection, setLocalSelection] = useState<OfflineSelection>();
  const openLocalWork = (work: WorkIdentity) => {
    const items = mediaDownloads.localParts(work);
    if (!items.length) return false;
    cancelShelfLookup();
    setLocalSelection({ items });
    return true;
  };

  const handleOpenFollowedMedia = async (entry: FollowedMediaEntry) => {
    // 即使后一次点击能通过本地快照直接打开，也要先取消旧收藏的网络查询。
    cancelShelfLookup();
    const isDramaItem = entry.kind === 'drama';
    const openSavedVideo = () => !isDramaItem && openLocalWork({
      kind: 'video', sourceId: entry.record.sourceId, workId: entry.record.videoId,
    });
    if ((!entry.sourceAvailable || (typeof navigator !== 'undefined' && navigator.onLine === false)) && openSavedVideo()) return;
    const src = bookSources.find(
      (s) => s.id === entry.record.sourceId && s.enabled !== false
    );
    if (!src) {
      showToast(
        isDramaItem
          ? '该短剧所属剧源已移除或停用，请先在书城重新启用后再续看。'
          : '该影片所属片源已移除或停用，请先在书城重新启用后再续看。',
        'warning'
      );
      return;
    }
    const existingWatch =
      videoWatchHistory.find((rec) => rec.key === entry.key) ?? null;
    const cached = loadVideoCatalogSnapshot(`${src.id}::`);
    const directVideo = resolveVideoItemFromFavorite(entry.record,
      cached?.catalogUrl === src.catalogUrl && !isVideoCatalogSnapshotStale({ loadedAt: cached.loadedAt })
        ? cached.items : null);
    if (directVideo) {
      warmVideoPlaybackTarget(directVideo, existingWatch, { isWeb: Platform.OS === 'web' });
      setShelfMediaSession({
        video: directVideo,
        sourceId: src.id,
        sourceName: src.name,
        kind: entry.kind,
      });
      return;
    }
    const controller = new AbortController();
    shelfMediaAbortRef.current = controller;
    setOpeningShelfMediaKey(entry.key);
    try {
      const res = await fetchVideoSourceCatalog({
        catalogUrl: isDramaItem
          ? buildDramaSearchCatalogUrl(src.catalogUrl)
          : src.catalogUrl,
        page: 1,
        query: entry.record.title,
        adultSource: getVideoSourceAccess(src).adult,
        skipCategoryHydrate: true,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const hit =
        res.items.find((video) => video.id === entry.record.videoId) ??
        res.items.find((video) => video.title === entry.record.title);
      if (hit) {
        warmVideoPlaybackTarget(hit, existingWatch, { isWeb: Platform.OS === 'web' });
        setShelfMediaSession({
          video: hit,
          sourceId: src.id,
          sourceName: src.name,
          kind: entry.kind,
        });
        return;
      }
      if (openSavedVideo()) return;
      showToast(
        isDramaItem
          ? '未能从剧源重新定位该短剧，请去书城重新选择。'
          : '未能从片源重新定位该影片，请去书城重新选择。',
        'warning'
      );
    } catch {
      if (!controller.signal.aborted && !openSavedVideo()) {
        showToast('片源连接失败，请稍后重试。', 'error');
      }
    } finally {
      if (shelfMediaAbortRef.current === controller) {
        shelfMediaAbortRef.current = null;
        setOpeningShelfMediaKey(null);
      }
    }
  };

  const handleRemoveFollowedMedia = (entry: FollowedMediaEntry) => {
    if (openingShelfMediaKey === entry.key) cancelShelfLookup();
    removeMediaFavorite(entry.record.sourceId, entry.record.videoId);
    setMediaFavorites(loadMediaFavorites());
    showToast(
      entry.kind === 'drama'
        ? `已取消追剧《${entry.record.title}》`
        : `已取消收藏《${entry.record.title}》`,
      'info'
    );
  };

  const shelfProgressDirty = useRef(false);
  const handleSaveShelfVideoProgress = React.useCallback((payload: VideoWatchProgressPayload) => {
    saveVideoWatchRecord(payload);
    shelfProgressDirty.current = true;
  }, []);
  useEffect(() => {
    // 播放期间不重绘整张书架。等子播放器卸载并写入最后的进度，再刷新续播卡片。
    if (!shelfMediaSession && shelfProgressDirty.current) {
      shelfProgressDirty.current = false;
      setVideoWatchHistory(loadVideoWatchHistory());
    }
  }, [shelfMediaSession]);
  const closeShelfMedia = React.useCallback(() => {
    setShelfMediaSession(null);
    setMediaFavorites(loadMediaFavorites());
  }, []);

  const handleUpdateShelfVideoSeriesPrefs = (prefs: VideoSeriesPrefsPatch) => {
    if (!shelfMediaSession) return;
    updateVideoSeriesPrefs(shelfMediaSession.sourceId, shelfMediaSession.video.id, prefs, {
      title: shelfMediaSession.video.title,
      posterUrl: shelfMediaSession.video.posterUrl,
      rating: shelfMediaSession.video.rating,
    });
    setVideoWatchHistory(loadVideoWatchHistory());
  };

  const handleOpenFollowedComic = (entry: FollowedComicEntry) => {
    cancelShelfLookup();
    const comicSrc = bookSources.find(
      (s) => s.id === entry.record.sourceId && s.enabled !== false
    );
    if ((!comicSrc || (typeof navigator !== 'undefined' && navigator.onLine === false)) &&
        openLocalWork({ kind: 'comic', sourceId: entry.record.sourceId, workId: entry.record.bookId })) return;
    if (!comicSrc) {
      showToast('该漫画所属漫源已移除或停用，请先在书城重新启用后再续看。', 'warning');
      return;
    }
    const catalog = bookSourceCatalogs[entry.record.sourceId]?.catalog ?? null;
    const book = resolveBookItemFromComicRecord(entry.record, catalog);
    setOnlineComicSession({
      book,
      sourceId: entry.record.sourceId,
      initialChapterIndex: entry.record.chapterIndex,
      initialChapterId: entry.record.chapterId || undefined,
      initialPageIndex: entry.record.pageIndex,
    });
  };

  const handleToggleFollowedComic = (entry: FollowedComicEntry) => {
    const updated = toggleComicFollow({
      sourceId: entry.record.sourceId,
      bookId: entry.record.bookId,
      title: entry.record.title,
      author: entry.record.author,
      coverUrl: entry.record.coverUrl,
      protocol: entry.record.protocol,
      comicReadingHint: entry.record.comicReadingHint,
      downloadUrl: entry.record.downloadUrl,
    });
    setComicWatchHistory(loadComicWatchHistory());
    showToast(
      updated.followed ? `已追漫《${entry.record.title}》` : `已取消追漫《${entry.record.title}》`,
      'info'
    );
  };

  const handleSaveOnlineComicProgress = (payload: OnlineComicProgressPayload) => {
    if (!onlineComicSession) return;
    const { book, sourceId } = onlineComicSession;
    const catalog = bookSourceCatalogs[sourceId]?.catalog ?? null;
    saveComicWatchRecord({
      sourceId,
      bookId: book.id,
      title: book.title,
      author: book.author,
      coverUrl: book.coverUrl ?? null,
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
  };

  // 1. 我的书架：仅展示用户真实下载/导入且未移出的图书，支持最近阅读 / 阅读进度 / 书名排序
  const [comicPositions, setComicPositions] = useState<ReturnType<typeof loadShelfComicPositions>>(() => new Map());
  useFocusEffect(React.useCallback(() => {
    const sync = () => {
      const next = loadShelfComicPositions(allUserBooks, readingProgressByBook);
      setComicPositions(prev => prev.size === 0 && next.size === 0 ? prev : next);
    };
    sync();
    // 返回书架时，条漫的最后一次滚动可能还在等待写入。
    return subscribeComicPageProgress(sync);
  }, [allUserBooks, readingProgressByBook]));
  const bookStatus = React.useCallback((book: EnhancedBookShelfItem) =>
    shelfReadingStatus(book, readingProgressByBook[book.id], comicPositions.get(book.id)),
  [readingProgressByBook, comicPositions]);

  const userBooks = useMemo(() => {
    const list = allUserBooks.filter((b) => !hiddenBookIdSet.has(b.id));
    const match = localMatcher(shelfSearch);
    const filtered = match ? list.filter(b => match(b.title, b.author, b.categoryLabel)) : list;
    return [...filtered].sort((a, b) => {
      if (shelfSort === 'progress') {
        const delta = bookStatus(b).percent - bookStatus(a).percent;
        if (delta) return delta;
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
  }, [allUserBooks, hiddenBookIdSet, shelfSearch, shelfSort, readingProgressByBook, bookStatus]);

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
    if (userBooks.length === 1) return userBooks;
    return userBooks.filter((b) => b.id !== activeHeroBook.id);
  }, [userBooks, activeHeroBook]);

  type ShelfLedgeSlot =
    | { kind: 'book'; book: EnhancedBookShelfItem }
    | { kind: 'store_slot' }
    | { kind: 'import_slot' };

  const shelfLedgeSlots = useMemo<ShelfLedgeSlot[]>(() => {
    const items: ShelfLedgeSlot[] = shelfLedgeBooks.map((book) => ({
      kind: 'book',
      book,
    }));
    if (shelfManageMode || shelfSearch.trim().length > 0 || userBooks.length === 0) {
      return items;
    }
    items.push({ kind: 'store_slot' });
    if (userBooks.length === 1) {
      items.push({ kind: 'import_slot' });
    }
    return items;
  }, [shelfLedgeBooks, shelfManageMode, shelfSearch, userBooks.length]);

  const shelfSlotRows = useMemo(
    () => chunkIntoRows(shelfLedgeSlots, shelfColumns),
    [shelfLedgeSlots, shelfColumns]
  );

  const selectedManageBookIdSet = useMemo(
    () => new Set(selectedManageBookIds),
    [selectedManageBookIds]
  );

  const selectedManageBooks = useMemo(
    () => userBooks.filter((b) => selectedManageBookIdSet.has(b.id)),
    [userBooks, selectedManageBookIdSet]
  );

  // 取消筛选、恢复隐藏书或重新载入书架时，不能悄悄把旧选择加回删除范围。
  useEffect(() => {
    if (selectedManageBookIds.length > selectedManageBooks.length) {
      setSelectedManageBookIds(selectedManageBooks.map(book => book.id));
    }
  }, [selectedManageBookIds.length, selectedManageBooks]);

  const allVisibleBooksSelected =
    userBooks.length > 0 && selectedManageBooks.length === userBooks.length;

  const mainTabIndex = mainTab === 'shelf' ? 0 : mainTab === 'notes' ? 1 : 2;
  const { slotWidth: segItemWidth, trackProps: shelfTrackProps } = useIndicatorTrack(3, 4);
  const segTranslateX = useSlidingIndicator(mainTabIndex, segItemWidth, reduceMotion);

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

  const lookupSection = useMemo(() => shelfSectionLookup(bookShelf), [bookShelf]);

  // 聚合所有已打书签的章节（来源 readingProgressByBook[bookId].bookmarkedCardIds）
  const resolvedBookmarks = useMemo<ResolvedBookmarkEntry[]>(() => {
    const entries: ResolvedBookmarkEntry[] = [];
    for (const [bookId, prog] of Object.entries(readingProgressByBook)) {
      const ids = prog.bookmarkedCardIds ?? [];
      if (ids.length === 0) continue;
      for (const cardId of ids) {
        const section = lookupSection(bookId, cardId);
        let chapterTitle = section?.chapterTitle ?? '';
        let sectionTitle = section?.sectionTitle ?? '';
        if (!sectionTitle) {
          const kb = knowledgeMap.get(cardId);
          chapterTitle = kb?.chapterTitle?.trim() || prog.chapterTitle || '';
          sectionTitle = kb?.sectionTitle?.trim() || kb?.title || '已收藏章节';
        }
        entries.push({
          key: `${bookId}:${cardId}`,
          bookId,
          bookTitle: section?.bookTitle || knowledgeMap.get(cardId)?.bookTitle || '我的图书',
          cardId,
          chapterTitle: chapterTitle || '章节书签',
          sectionTitle,
        });
      }
    }
    return entries;
  }, [readingProgressByBook, lookupSection, knowledgeMap]);

  const reviewPlan = useMemo(() => buildReviewSchedule(
    knowledgeItems, todayDate, dailyStudyQueue.filter(r => r.kind === 'review').map(r => r.item.id)
  ), [dailyStudyQueue, knowledgeItems, todayDate]);
  const allReviewCount = reviewPlan.due.length + reviewPlan.upcoming.length;
  const noteCount = readingNotes.length + resolvedBookmarks.length + favoriteReplies.length;
  const noteResults = useMemo(() => {
    const match = localMatcher(noteSearch);
    if (!match) return { readingNotes, resolvedBookmarks, favoriteReplies, reviewPlan };
    const matchesReview = (item: KnowledgeItem) => match(
      item.bookTitle, item.chapterTitle, item.sectionTitle, item.title, item.summary, item.nextReviewAt,
    );
    return {
      readingNotes: readingNotes.filter(note => match(note.bookTitle, note.chapterTitle, note.passage, note.note)),
      resolvedBookmarks: resolvedBookmarks.filter(bm => match(bm.bookTitle, bm.chapterTitle, bm.sectionTitle)),
      favoriteReplies: favoriteReplies.filter(fav =>
        match(fav.topicLabel, fav.text, fav.rawExcerpt, favoriteSourceName(fav.source))),
      reviewPlan: {
        due: reviewPlan.due.filter(matchesReview),
        upcoming: reviewPlan.upcoming.filter(matchesReview),
      },
    };
  }, [noteSearch, readingNotes, resolvedBookmarks, favoriteReplies, reviewPlan]);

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
    options?: { openToc?: boolean; noteId?: string }
  ) => {
    const cleanCard = cardId?.trim() || '';
    const queryParts: string[] = [];
    if (cleanCard) {
      queryParts.push(`cardId=${encodeURIComponent(cleanCard)}`);
    }
    if (options?.openToc) {
      queryParts.push('openToc=1');
    }
    if (options?.noteId) {
      queryParts.push('noteId=' + encodeURIComponent(options.noteId));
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
    closeBookActions();
    if (applyShelfVisibility(next)) {
      showToast(`已隐藏《${book.title}》，可在管理中恢复`, 'info');
    }
  };

  const handleConfirmDeleteBook = async (book: EnhancedBookShelfItem) => {
    if (deletingBook) return;
    setDeletingBook(true);
    try {
      await deleteBookFromShelf(book.id, { deleteNotes: deleteBookNotes });
      setSelectedManageBookIds((prev) => prev.filter((id) => id !== book.id));
      if (hiddenBookIds.includes(book.id)) {
        const nextHidden = hiddenBookIds.filter((id) => id !== book.id);
        applyShelfVisibility(nextHidden);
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
    setSelectedManageBookIds([]);
    if (applyShelfVisibility(next)) {
      showToast(`已隐藏 ${ids.length} 本书，可在管理中恢复`, 'info');
    }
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
        applyShelfVisibility(nextHidden);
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
    if (applyShelfVisibility([])) showToast('已恢复所有移出书架的图书', 'success');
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
    setDirectoryOpen(false);
    setImportSourceMode('file');
    setPickedLocalFile(null);
    setEncodingOpen(false);
    customTitle.current = false;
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
    if (directoryOpen) {
      setDirectoryOpen(false);
      return;
    }
    if (previewJob.current) {
      previewJob.current.abort();
      return;
    }
    if (pickingFile || committing) return;
    setImportOpen(false);
    resetImportModal();
    setRefineError('');
  };

  const previewOnDevice = async (input: Parameters<typeof previewDocumentImport>[0]) => {
    if (previewJob.current) return;
    const job = new AbortController();
    previewJob.current = job;
    setPreviewStatus('正在识别章节…');
    let lastUpdate = 0;
    try {
      const preview = await previewDocumentImport({
        ...input,
        localOnly: true,
        signal: job.signal,
        onProgress: (done, total) => {
          const now = Date.now();
          if (job.signal.aborted || now - lastUpdate < 100 || done === total) return;
          lastUpdate = now;
          setPreviewStatus(`正在整理 ${done} / ${total} 节`);
        },
      });
      if (!job.signal.aborted) return preview;
    } catch (error) {
      if (!job.signal.aborted) throw error;
    } finally {
      previewJob.current = null;
      setPreviewStatus('');
    }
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
    setPickerNotice(null);
    try {
      // 关键修复：直接传 bytes + fileName + mimeType，不传压平的 rawText，完整保留 parsedChapters 与同名章节！
      const preview = await previewOnDevice({
        bytes: file.bytes,
        fileName: file.fileName,
        mimeType: file.mimeType,
        textEncoding: file.textEncoding,
        title: options?.bookTitle?.trim() || undefined,
        bookTitle: options?.bookTitle?.trim() || undefined,
        bookAuthor: options?.bookAuthor?.trim() || undefined,
        bookCoverColor: options?.bookCoverColor || importCoverColor,
        dimension: options?.dimension ?? importDim,
      });
      if (!preview) return;
      if (importPreview && !preview.cards.length) {
        setRefineError('此编码下没有可读正文，已保留上次预览。');
        return;
      }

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

      setPickedLocalFile(file);
      setImportPreview(preview);
      setSkipDuplicates(Boolean(matchingEdition(preview.cards, allUserBooks, hiddenBookIdSet)));
    } catch {
      if (importPreview) setRefineError('切换编码失败，已保留上次预览。');
      setPickerNotice('暂时无法解析，请检查文件格式或改用粘贴正文。');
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
      setEncodingOpen(false);
      setLocalOnly(true);
      setLocalOnlyLockedByRisk(false);
      setImportPreview(null);

      await runPreviewForLocalFile(payload, {
        bookTitle: customTitle.current ? importTitle : undefined,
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

  const changeTextEncoding = (textEncoding?: BookTextEncoding) => {
    if (!pickedLocalFile || previewing || pickingFile || committing || pickedLocalFile.textEncoding === textEncoding) return;
    void runPreviewForLocalFile({ ...pickedLocalFile, textEncoding }, {
      bookTitle: customTitle.current ? importTitle : undefined,
      bookAuthor: importAuthor,
      bookCoverColor: importCoverColor,
      dimension: importDim,
    });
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

    try {
      const cleanTitle = importTitle.trim() || undefined;
      const cleanAuthor = importAuthor.trim() || undefined;
      const preview = await previewOnDevice({
        title: cleanTitle,
        bookTitle: cleanTitle,
        bookAuthor: cleanAuthor,
        bookCoverColor: importCoverColor,
        rawText: content,
        dimension: importDim,
      });
      if (!preview) return;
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
      }, { showSuccessToast: false });
      const targetBookId = res.bookId || importPreview.bookId;
      if (targetBookId && hiddenBookIds.includes(targetBookId)) {
        const nextHidden = hiddenBookIds.filter((id) => id !== targetBookId);
        applyShelfVisibility(nextHidden);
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
          savedChapters: res.skippedCount
            ? new Set(res.createdItems.map(item => item.chapterId || item.chapterIndex || item.id)).size
            : importPreview.totalRealChapters,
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

  const matchedEdition = useMemo(
    () => matchingEdition(importPreview?.cards ?? [], allUserBooks, hiddenBookIdSet),
    [importPreview, allUserBooks, hiddenBookIdSet]
  );
  const uniqueSections = useMemo(
    () => selectImportSections(importPreview?.cards ?? [], true), [importPreview]
  );
  const duplicateCount = (importPreview?.cards.length ?? 0) - uniqueSections.length;
  const retained = useMemo(() => new Set(uniqueSections), [uniqueSections]);
  const previewChapterGroups = useMemo(
    () => importChapters(importPreview?.cards ?? [], retained),
    [importPreview, retained],
  );
  const importHashes = useMemo(
    () => (skipDuplicates ? uniqueSections : importPreview?.cards ?? []).map(card => card.contentHash),
    [importPreview, uniqueSections, skipDuplicates]
  );
  const willImportCount = importHashes.length;
  const importingOnline = committing && !localOnly;
  const previewWarnings = importPreview?.warnings ?? [];
  const textSample = useMemo(() => {
    if (!importPreview?.textEncoding) return '';
    return importPreview.cards.slice(0, 2).map(card => card.rawSourceText.slice(0, 180))
      .join(' ').replace(/\s+/g, ' ').trim().slice(0, 160).replace(/[\ud800-\udbff]$/, '');
  }, [importPreview]);
  const previewHasAnyRiskOrWarning = Boolean(
    previewWarnings.length > 0 ||
      importPreview?.requiresLocalReview ||
      importPreview?.forcedLocalOnly ||
      localOnlyLockedByRisk
  );

  const isCompletelyEmptyShelf =
    allUserBooks.length === 0 &&
    totalFollowedComicsCount === 0 &&
    totalFollowedMediaCount === 0;

  // ---------------------------------------------------------------------------
  // 渲染 3 个主分段视图
  // ---------------------------------------------------------------------------

  const renderFollowedComicsSection = () => {
    if (followedComicEntries.length === 0) return null;
    const isSingleFollowed = followedComicEntries.length === 1;
    const renderCard = (entry: FollowedComicEntry) => (
      <View
        key={entry.key}
        testID={`shelf-followed-comic-${entry.record.bookId}`}
        style={[
          styles.followedComicCard,
          isSingleFollowed && styles.followedComicCardFull,
        ]}
      >
        <View style={styles.followedComicCardMain}>
          <Pressable
            onPress={() => handleOpenFollowedComic(entry)}
            accessibilityRole="button"
            accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》，${entry.progressLabel}`}
            style={({ pressed }) => [
              styles.followedComicCoverHit,
              pressed && styles.tactilePressed,
            ]}
          >
            <ComicPosterCover
              width={isSingleFollowed ? 60 : 54}
              height={isSingleFollowed ? 80 : 72}
              coverUri={entry.record.coverUrl}
              title={entry.record.title}
              readingHint={entry.record.comicReadingHint}
              borderRadius={9}
              compact
            />
          </Pressable>

          <View style={styles.followedComicCopy}>
            <Pressable
              onPress={() => handleOpenFollowedComic(entry)}
              accessibilityRole="button"
              accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》`}
              style={({ pressed }) => [
                styles.followedComicTextHit,
                pressed && styles.tactilePressed,
              ]}
            >
              <Text style={styles.followedComicBookTitle} numberOfLines={1}>
                {entry.record.title}
              </Text>
              <Text style={styles.followedComicSource} numberOfLines={1}>
                {entry.sourceName}
                {!entry.sourceAvailable ? ' · 已停用' : ''}
              </Text>
              <Text style={styles.followedComicProgress} numberOfLines={1}>
                {entry.progressLabel}
              </Text>
            </Pressable>

            <View style={styles.followedComicFooterRow}>
              <Pressable
                onPress={() => handleOpenFollowedComic(entry)}
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》`}
                style={({ pressed }) => [
                  styles.followedComicActionPill,
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text style={[styles.followedComicActionText, WEB_NOWRAP_STYLE]}>
                  {entry.actionLabel}
                </Text>
              </Pressable>
              <OfflineWorkShortcut title={entry.record.title} onOpen={openLocalWork}
                work={{ kind: 'comic', sourceId: entry.record.sourceId, workId: entry.record.bookId }} />
              <Pressable
                onPress={() => handleToggleFollowedComic(entry)}
                hitSlop={resolveTouchHitSlop(28)}
                accessibilityRole="button"
                accessibilityLabel={`取消追漫《${entry.record.title}》`}
                style={({ pressed }) => [
                  styles.followedComicRemoveBtn,
                  pressed && styles.tactilePressed,
                ]}
              >
                <Text style={[styles.followedComicRemoveText, WEB_NOWRAP_STYLE]}>
                  移除
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    );

    return (
      <View style={styles.followedComicSection} testID="shelf-followed-comics-section">
        <View style={styles.followedComicHeader}>
          <View style={styles.followedComicTitleRow}>
            <View style={styles.followedComicDot} />
            <Text {...DAWN_SERIF_WEB_ATTR} style={styles.followedComicTitle}>
              在线追漫
            </Text>
            <View style={styles.followedComicCountPill}>
              <Text style={styles.followedComicCountText}>
                {followedComicEntries.length} 部
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => router.navigate('/(tabs)/store' as Href)}
            hitSlop={resolveTouchHitSlop(32)}
            accessibilityRole="button"
            accessibilityLabel="去书城发现更多漫画"
            style={({ pressed }) => [
              styles.followedComicMoreBtn,
              pressed && styles.tactilePressed,
            ]}
          >
            <Text style={[styles.followedComicMoreText, WEB_NOWRAP_STYLE]}>
              找漫
            </Text>
            <ChevronIcon size={10.5} color={activePalette.pine} />
          </Pressable>
        </View>

        {isSingleFollowed ? (
          renderCard(followedComicEntries[0]!)
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.followedComicRow}
          >
            {followedComicEntries.map(renderCard)}
          </ScrollView>
        )}
      </View>
    );
  };

  const renderFollowedMediaSection = () => {
    if (followedMediaEntries.length === 0) return null;
    const isSingle = displayedFollowedMediaEntries.length === 1;
    const showFilterPills = followedDramaCount > 0 && followedVideoCount > 0;
    const renderCard = (entry: FollowedMediaEntry) => {
      const isDramaItem = entry.kind === 'drama';
      const isBusy = openingShelfMediaKey === entry.key;
      return (
        <View
          key={entry.key}
          testID={`shelf-followed-media-${entry.record.videoId}`}
          style={[
            styles.followedComicCard,
            isWide && !isSingle && styles.followedComicCardWide,
            isSingle && styles.followedComicCardFull,
          ]}
        >
          <View style={styles.followedComicCardMain}>
            <Pressable
              onPress={() => void handleOpenFollowedMedia(entry)}
              disabled={isBusy}
              accessibilityRole="button"
              accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》，${entry.progressLabel}`}
              style={({ pressed }) => [
                styles.followedComicCoverHit,
                pressed && styles.tactilePressed,
              ]}
            >
              <VideoPosterCover
                width={isSingle ? 60 : 54}
                height={isSingle ? 80 : 72}
                title={entry.record.title}
                posterUrl={entry.record.posterUrl}
                rating={entry.record.rating}
                borderRadius={9}
                compact
              />
            </Pressable>

            <View style={styles.followedComicCopy}>
              <Pressable
                onPress={() => void handleOpenFollowedMedia(entry)}
                disabled={isBusy}
                accessibilityRole="button"
                accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》`}
                style={({ pressed }) => [
                  styles.followedComicTextHit,
                  pressed && styles.tactilePressed,
                ]}
              >
                <View style={styles.followedMediaTitleRow}>
                  <View
                    style={[
                      styles.followedMediaKindPill,
                      isDramaItem
                        ? styles.followedMediaKindDrama
                        : styles.followedMediaKindVideo,
                    ]}
                  >
                    <Text
                      style={[
                        styles.followedMediaKindText,
                        isDramaItem
                          ? styles.followedMediaKindTextDrama
                          : styles.followedMediaKindTextVideo,
                      ]}
                    >
                      {entry.kindLabel}
                    </Text>
                  </View>
                  <Text style={styles.followedComicBookTitle} numberOfLines={1}>
                    {entry.record.title}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.followedComicSource,
                    isDramaItem && styles.followedMediaSourceDrama,
                  ]}
                  numberOfLines={1}
                >
                  {entry.sourceName}
                  {!entry.sourceAvailable ? ' · 已停用' : ''}
                </Text>
                <Text style={styles.followedComicProgress} numberOfLines={1}>
                  {entry.progressLabel}
                </Text>
              </Pressable>

              <View style={styles.followedComicFooterRow}>
                <Pressable
                  onPress={() => void handleOpenFollowedMedia(entry)}
                  disabled={isBusy}
                  hitSlop={resolveTouchHitSlop(28)}
                  accessibilityRole="button"
                  accessibilityLabel={`${entry.actionLabel}《${entry.record.title}》`}
                  style={({ pressed }) => [
                    styles.followedComicActionPill,
                    isDramaItem && styles.followedMediaActionDrama,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  {isBusy ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text
                      style={[
                        styles.followedComicActionText,
                        isDramaItem && { color: '#FFFFFF' },
                        WEB_NOWRAP_STYLE,
                      ]}
                    >
                      {entry.actionLabel}
                    </Text>
                  )}
                </Pressable>
                {!isDramaItem && <OfflineWorkShortcut title={entry.record.title} onOpen={openLocalWork}
                  work={{ kind: 'video', sourceId: entry.record.sourceId, workId: entry.record.videoId }} />}
                <Pressable
                  onPress={() => handleRemoveFollowedMedia(entry)}
                  hitSlop={resolveTouchHitSlop(28)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isDramaItem
                      ? `取消追剧《${entry.record.title}》`
                      : `取消收藏《${entry.record.title}》`
                  }
                  style={({ pressed }) => [
                    styles.followedComicRemoveBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text style={[styles.followedComicRemoveText, WEB_NOWRAP_STYLE]}>
                    移除
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </View>
      );
    };

    return (
      <View style={styles.followedComicSection} testID="shelf-followed-media-section">
        <View style={styles.followedComicHeader}>
          <View style={styles.followedComicTitleRow}>
            <View style={styles.followedMediaDot} />
            <Text {...DAWN_SERIF_WEB_ATTR} style={styles.followedComicTitle}>
              追剧与收藏
            </Text>
            <View style={styles.followedMediaCountPill}>
              <Text style={styles.followedMediaCountText}>
                {followedMediaEntries.length} 部
              </Text>
            </View>
          </View>
          <Pressable
            onPress={() => router.navigate('/(tabs)/store' as Href)}
            hitSlop={resolveTouchHitSlop(32)}
            accessibilityRole="button"
            accessibilityLabel="去书城发现更多影视与短剧"
            style={({ pressed }) => [
              styles.followedMediaMoreBtn,
              pressed && styles.tactilePressed,
            ]}
          >
            <Text style={[styles.followedMediaMoreText, WEB_NOWRAP_STYLE]}>
              找片
            </Text>
            <ChevronIcon size={10.5} color={isObsidianTheme ? '#FFB299' : '#C9471E'} />
          </Pressable>
        </View>

        {showFilterPills ? (
          <View accessibilityRole="tablist" accessibilityLabel="追剧与影视收藏" style={styles.followedMediaFilterRow}>
            {(
              [
                { id: 'all', label: `全部 (${followedMediaEntries.length})` },
                { id: 'drama', label: `短剧 (${followedDramaCount})` },
                { id: 'video', label: `影视 (${followedVideoCount})` },
              ] as const
            ).map((tab) => {
              const active = effectiveMediaShelfFilter === tab.id;
              return (
                <Pressable
                  key={tab.id}
                  testID={`shelf-media-filter-${tab.id}`}
                  onPress={() => {
                    cancelShelfLookup();
                    setMediaShelfFilter(tab.id);
                  }}
                  accessibilityRole="tab"
                  aria-selected={active}
                  style={({ pressed }) => [
                    styles.followedMediaFilterPill,
                    active && styles.followedMediaFilterPillActive,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.followedMediaFilterText,
                      active && styles.followedMediaFilterTextActive,
                      WEB_NOWRAP_STYLE,
                    ]}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {isSingle ? (
          renderCard(displayedFollowedMediaEntries[0]!)
        ) : (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.followedComicRow}
          >
            {displayedFollowedMediaEntries.map(renderCard)}
          </ScrollView>
        )}
      </View>
    );
  };

  const renderLibrarySearch = (kind: 'shelf' | 'notes') => {
    const notes = kind === 'notes';
    const value = notes ? noteSearch : shelfSearch;
    const setValue = notes ? setNoteSearch : setShelfSearch;
    return (
      <View
        style={styles.searchBox}
        {...(Platform.OS === 'web' ? { dataSet: { searchShell: kind } } as object : {})}
      >
        <SearchIcon size={15} color={activePalette.subtle} />
        <TextInput
          value={value}
          onChangeText={setValue}
          accessibilityLabel={notes ? '搜索笔记、书签、收藏和复习计划' : '搜索书架、追漫和影视收藏'}
          placeholder={notes ? '搜索书名、摘录、想法或收藏' : '搜索书名、作者、漫画或影视'}
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={100}
          returnKeyType="search"
          placeholderTextColor={activePalette.subtle}
          style={styles.searchInput}
        />
        {value.length > 0 ? (
          <Pressable
            onPress={() => setValue('')}
            accessibilityRole="button"
            accessibilityLabel={notes ? '清空笔记搜索' : '清空书架搜索'}
            hitSlop={resolveTouchHitSlop(32)}
            style={styles.clearBtn}
          >
            <Text style={styles.clearBtnText}>清空</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const renderShelfTab = () => {
    const heroStatus = activeHeroBook ? bookStatus(activeHeroBook) : null;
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
    const mediaFound = followedComicEntries.length > 0 || followedMediaEntries.length > 0;
    return (
      <View style={styles.sectionStack}>
        {allUserBooks.length - hiddenUserBooksCount > 6 || totalFollowedComicsCount > 0 ||
          totalFollowedMediaCount > 0 || shelfSearch ? renderLibrarySearch('shelf') : null}
        {/* 跨源在线追漫分区：点击阅读器或详情页「+ 追漫」后实时直达此处，零下载一键续看 */}
        {renderFollowedComicsSection()}

        {/* 跨源追剧与影视收藏分区：短剧「追剧」与影视「收藏」统一归档至此，一键续播 */}
        {renderFollowedMediaSection()}

        {/* 方案 A · 清透冰玻「正在精读」主卡（左 3D 书封 + 右标题/柔光进度条 + 松绿主读 / 柔暖轻练双钮） */}
        {activeHeroBook && heroTarget && heroStatus ? (
          <View
            testID="shelf-hero-card"
            {...(Platform.OS === 'web'
              ? ({
                  dataSet: {
                    dawn3b1Book: '1',
                    ...(reduceMotion ? {} : { dawn3b1Hero: '1' }),
                  },
                } as Record<string, unknown>)
              : {})}
            style={[styles.heroReadingCard, width < 360 && { padding: 12 }]}
          >
            {Platform.OS === 'web' ? (
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    backgroundImage: `radial-gradient(circle at 14% 20%, ${hexToRgba(activeHeroBook.coverColor, isObsidianTheme ? 0.16 : 0.11)}, transparent 64%)`,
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

            <View style={[styles.heroReadingRow, width < 360 && { gap: 10 }]}>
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
                  width={isWide ? 116 : isCompact ? 74 : 86}
                  height={isWide ? 162 : isCompact ? 104 : 120}
                  coverUri={activeHeroBook.coverUri}
                  coverColor={activeHeroBook.coverColor}
                  coverAccent={activeHeroBook.coverAccent}
                  guide={activeHeroBook.source === 'builtin'}
                  title={activeHeroBook.title}
                  progressLabel={heroStatus.percent ? heroStatus.label : undefined}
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
                      style={[
                        styles.heroBreathDot,
                        Platform.OS === 'web'
                          ? ({
                              boxShadow: isObsidianTheme
                                ? '0 0 8px rgba(53,211,148,0.62)'
                                : '0 0 8px rgba(25,94,71,0.44)',
                            } as unknown as ViewStyle)
                          : null,
                      ]}
                    />
                    <Text style={styles.heroLiveKickerText}>
                      {readingProgressByBook[activeHeroBook.id] ? '正在精读' : '从这里开始'}
                    </Text>
                  </View>
                  <Text style={styles.heroPctText}>
                    {heroStatus.label}
                  </Text>
                </View>

                <Text
                  {...DAWN_SERIF_WEB_ATTR}
                  style={styles.heroBookTitle}
                  numberOfLines={2}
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
                    {...(Platform.OS === 'web' && !reduceMotion
                      ? ({ dataSet: { dawn3b1Prog: '1' } } as Record<string, unknown>)
                      : {})}
                    style={[
                      styles.progressFillGreen,
                      {
                        width: `${heroStatus.percent}%`,
                      },
                    ]}
                  />
                </View>

                <View style={styles.heroActionsRow}>
                  <Pressable
                    testID="shelf-hero-read-btn"
                    onPress={() =>
                      openBookAtCard(activeHeroBook.id, heroTarget.cardId)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`继续阅读《${activeHeroBook.title}》`}
                    {...(Platform.OS === 'web'
                      ? ({ dataSet: { dawn3b1Cta: '1' } } as Record<string, unknown>)
                      : {})}
                    style={({ pressed }) => [
                      styles.heroReadBtn,
                      width < 360 && { minWidth: 0, paddingHorizontal: 6 },
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={[styles.heroReadBtnText, WEB_NOWRAP_STYLE]}>
                      {readingProgressByBook[activeHeroBook.id] ? '继续阅读' : '开始阅读'}
                    </Text>
                  </Pressable>

                  <Pressable
                    testID="shelf-hero-speak-btn"
                    onPress={() =>
                      void handleOpenVoicePracticeForBook(activeHeroBook)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`用《${activeHeroBook.title}》开口练`}
                    {...(Platform.OS === 'web'
                      ? ({ dataSet: { dawn3b1Cta: '1' } } as Record<string, unknown>)
                      : {})}
                    style={({ pressed }) => [
                      styles.heroSpeakBtn,
                      width < 360 && { minWidth: 0, paddingHorizontal: 8 },
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <MicIcon size={12.5} color={isObsidianTheme ? '#F4C078' : '#B44F22'} />
                    <Text style={[styles.heroSpeakBtnText, WEB_NOWRAP_STYLE]}>
                      开口练
                    </Text>
                  </Pressable>
                </View>
              </View>
            </View>
          </View>
        ) : null}

        {/* 空书架时隐藏排序条；有本地图书时展示「最近 / 进度 / 书名」+「去书城 ›」轻条 */}
        {allUserBooks.length > 0 ? (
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
                    {...(Platform.OS === 'web'
                      ? ({
                          dataSet: {
                            dawn3b1Cta: '1',
                            ...(active ? { dawn3b1Pill: 'active' } : {}),
                          },
                        } as Record<string, unknown>)
                      : {})}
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
              {...(Platform.OS === 'web'
                ? ({ dataSet: { dawn3b1Cta: '1' } } as Record<string, unknown>)
                : {})}
              style={({ pressed }) => [
                styles.goStoreCompactBtn,
                pressed && styles.tactilePressed,
              ]}
            >
              <Text style={[styles.goStoreCompactText, WEB_NOWRAP_STYLE]}>
                去书城
              </Text>
              <ChevronIcon size={11} color={activePalette.pine} />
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
                  aria-checked={allVisibleBooksSelected}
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

        {userBooks.length === 0 ? (
          mediaFound && shelfSearch.trim() ? null : mediaFound && hiddenUserBooksCount === 0 ? (
            start
          ) : (
          <View style={styles.emptyCard}>
            <View style={styles.emptyIconBox}>
              <BookIcon size={24} color={activePalette.pine} />
            </View>
            <Text {...DAWN_SERIF_WEB_ATTR} style={styles.emptyTitle}>
              {shelfSearch.trim()
                ? '书架中没有匹配的内容'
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
          )
        ) : shelfSlotRows.length === 0 ? start : null}
      </View>
    );
  };

  const renderShelfRow = (rowIdx: number) => {
    const row = shelfSlotRows[rowIdx]!;
    return (
      <View style={styles.shelfLedgeGroup}>
        {/* 方案 A · 3D 精装立体书 + 虚线「+ 挑本新书 / 导入书籍」卡位立于柔纸细檐搁板之上 */}
        <View style={styles.shelfLedgeBooksRow}>
          {row.map((slot, colIdx) => {
            const itemIndex = rowIdx * shelfColumns + colIdx;

            if (slot.kind === 'store_slot' || slot.kind === 'import_slot') {
              const isStoreSlot = slot.kind === 'store_slot';
              return (
                <Pressable
                  key={`slot-${slot.kind}`}
                  testID={isStoreSlot ? 'shelf-add-store-slot' : 'shelf-add-import-slot'}
                  onPress={
                    isStoreSlot
                      ? () => router.navigate('/(tabs)/store' as Href)
                      : handleOpenImportModal
                  }
                  accessibilityRole="button"
                  accessibilityLabel={
                    isStoreSlot ? '去书城挑本新书' : '导入本地电子书'
                  }
                  {...(Platform.OS === 'web'
                    ? ({
                        dataSet: {
                          dawn3b1Slot: '1',
                          ...(reduceMotion ? {} : { dawn3b1Stagger: '1' }),
                        },
                      } as Record<string, unknown>)
                    : {})}
                  style={({ pressed }) => [
                    styles.shelfLedgeBookCell,
                    Platform.OS === 'web' && !reduceMotion
                      ? ({
                          animationDelay: `${Math.min(itemIndex, 8) * 42}ms`,
                        } as unknown as ViewStyle)
                      : null,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <View
                    style={[
                      styles.shelfAddBookCard,
                      isStoreSlot
                        ? styles.shelfAddBookCardStore
                        : styles.shelfAddBookCardImport,
                    ]}
                  >
                    <View
                      {...(Platform.OS === 'web'
                        ? ({ dataSet: { dawn3b1SlotIcon: '1' } } as Record<string, unknown>)
                        : {})}
                      style={[
                        styles.shelfAddIconBadge,
                        isStoreSlot
                          ? styles.shelfAddIconBadgeStore
                          : styles.shelfAddIconBadgeImport,
                      ]}
                    >
                      {isStoreSlot ? (
                        <PlusIcon size={15} color={activePalette.pine} />
                      ) : (
                        <BookIcon size={14} color={activePalette.muted} />
                      )}
                    </View>
                    <Text
                      style={[
                        styles.shelfAddBookCaption,
                        { color: isStoreSlot ? activePalette.pine : activePalette.muted },
                      ]}
                      numberOfLines={1}
                    >
                      {isStoreSlot ? '挑本新书' : '导入书籍'}
                    </Text>
                  </View>
                </Pressable>
              );
            }

            const book = slot.book;
            const status = bookStatus(book);
            const { cardId: targetCardId } = resolveBookTargetCard(book);
            const originMeta = getShelfBookOriginMeta(book);
            const showPrivacyLock =
              originMeta.kind !== 'booksource' &&
              originMeta.kind !== 'builtin' &&
              book.privacyScope !== 'public';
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
                    : `打开《${book.title}》（${originMeta.label}），${status.label}，长按可管理`
                }
                style={({ pressed }) => [
                  styles.shelfLedgeBookCell,
                  Platform.OS === 'web' &&
                  !shelfManageMode &&
                  !reduceMotion
                    ? ({
                        animationDelay: `${Math.min(itemIndex, 8) * 42}ms`,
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
                  width={74}
                  height={102}
                  coverUri={book.coverUri}
                  coverColor={book.coverColor}
                  coverAccent={book.coverAccent}
                  guide={book.source === 'builtin'}
                  title={book.title}
                  progressLabel={status.percent ? status.label : undefined}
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

        {/* 方案 A · 日夜自适应柔光搁板 */}
        <View
          pointerEvents="none"
          style={[
            styles.paperLedgeBar,
            Platform.OS === 'web'
              ? ({
                  backgroundImage: isObsidianTheme
                    ? 'linear-gradient(180deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.03) 65%, transparent 100%)'
                    : 'linear-gradient(180deg, rgba(226,216,198,0.92) 0%, rgba(204,191,170,0.58) 58%, rgba(232,224,210,0.12) 100%)',
                  boxShadow: isObsidianTheme
                    ? '0 5px 12px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.10)'
                    : '0 5px 12px rgba(68,54,36,0.12), inset 0 1px 0 rgba(255,255,255,0.88)',
                } as unknown as ViewStyle)
              : null,
          ]}
        />

        {/* 搁板下方对齐书名 + 进度 / 卡位副标题 */}
        <View style={styles.shelfLedgeLabelsRow}>
          {row.map((slot) => {
            if (slot.kind === 'store_slot' || slot.kind === 'import_slot') {
              const isStoreSlot = slot.kind === 'store_slot';
              return (
                <View
                  key={`label-${slot.kind}`}
                  style={styles.shelfLedgeLabelCell}
                >
                  <Text
                    style={styles.shelfSlotLabelTitle}
                    numberOfLines={1}
                  >
                    {isStoreSlot ? '去书城' : '本地导入'}
                  </Text>
                  <Text
                    style={styles.shelfSlotLabelSub}
                    numberOfLines={1}
                  >
                    {isStoreSlot ? '发现好书' : 'EPUB / PDF'}
                  </Text>
                </View>
              );
            }

            const book = slot.book;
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
                  numberOfLines={2}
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
                    {bookStatus(book).label}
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
    );
  };

  const renderNotesTab = () => {
    const { readingNotes, resolvedBookmarks, favoriteReplies, reviewPlan } = noteResults;
    const reviewCount = reviewPlan.due.length + reviewPlan.upcoming.length;
    const totalAllCount = readingNotes.length + resolvedBookmarks.length + favoriteReplies.length + reviewCount;
    const filtering = Boolean(noteSearch.trim());
    const compactFilters = width <= 360;
    const filterChips: ReadonlyArray<{
      key: 'all' | 'notes' | 'bookmarks' | 'saved' | 'review';
      label: string;
      count: number;
      warmDot?: boolean;
    }> = [
      { key: 'all', label: '全部', count: totalAllCount },
      { key: 'notes', label: '划线笔记', count: readingNotes.length },
      { key: 'bookmarks', label: '书签', count: resolvedBookmarks.length },
      { key: 'saved', label: 'AI 收藏', count: favoriteReplies.length },
      ...(allReviewCount > 0 || noteView === 'review'
        ? [{ key: 'review' as const, label: '复习计划', count: reviewCount, warmDot: reviewCount > 0 }]
        : []),
    ];

    const emptySearch = filtering && !filterChips.find(chip => chip.key === noteView)?.count;
    const showReviewSection = !emptySearch && (noteView === 'review' || (noteView === 'all' && reviewCount > 0));
    const showNotesSection =
      !emptySearch && (noteView === 'notes' ||
      (noteView === 'all' && (readingNotes.length > 0 || totalAllCount === 0)));
    const showBookmarksSection =
      !emptySearch && (noteView === 'bookmarks' || (noteView === 'all' && resolvedBookmarks.length > 0));
    const showSavedSection =
      !emptySearch && (noteView === 'saved' || (noteView === 'all' && favoriteReplies.length > 0));

    const animatedBodyStyle =
      Platform.OS === 'web' || reduceMotion
        ? undefined
        : {
            opacity: notesFilterAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [0.35, 1],
            }),
            transform: [
              {
                translateY: notesFilterAnim.interpolate({
                  inputRange: [0, 1],
                  outputRange: [10, 0],
                }),
              },
            ],
          };

    return (
      <View style={styles.sectionStack}>
        {/* 方案 A · 单排清透冰玻筛选微胶囊（全出血横滑避免 360dp 下两位数溢出裁切） */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -16 }}
          contentContainerStyle={[styles.notesFilterRail, compactFilters && { gap: 5 }]}
          accessibilityRole="tablist"
        >
          {filterChips.map((chip) => {
            const active = noteView === chip.key;
            const chipWebProps =
              Platform.OS === 'web'
                ? ({
                    dataSet: {
                      notesChipBtn: '1',
                      ...(active && !reduceMotion ? { notesChip: 'active' } : {}),
                    },
                  } as Record<string, unknown>)
                : {};
            return (
              <Pressable
                key={chip.key}
                {...chipWebProps}
                accessibilityRole="tab"
                aria-selected={active}
                accessibilityLabel={`${chip.label}，${chip.count} 项`}
                hitSlop={resolveTouchHitSlop(36)}
                onPress={() => setNoteView(chip.key)}
                style={({ pressed }) => [
                  styles.notesFilterChip,
                  compactFilters && { paddingHorizontal: 8, gap: 4 },
                  active && styles.notesFilterChipActive,
                  pressed && styles.tactilePressed,
                ]}
              >
                {chip.warmDot && !active ? (
                  <View
                    style={styles.notesWarmPulseDot}
                    {...(Platform.OS === 'web' && !reduceMotion
                      ? ({ dataSet: { notesDot: '1' } } as Record<string, unknown>)
                      : {})}
                  />
                ) : null}
                <Text
                  style={[
                    styles.notesFilterChipText,
                    active && styles.notesFilterChipTextActive,
                    WEB_NOWRAP_STYLE,
                  ]}
                  numberOfLines={1}
                >
                  {chip.label}
                </Text>
                <Text
                  style={[
                    styles.notesFilterChipCount,
                    active && styles.notesFilterChipCountActive,
                  ]}
                >
                  {chip.count}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {noteCount + allReviewCount > 0 || noteSearch ? renderLibrarySearch('notes') : null}
        <Animated.View
          key={`notes-view-${noteView}`}
          style={[styles.notesFeedStack, animatedBodyStyle]}
          {...(Platform.OS === 'web' && !reduceMotion
            ? ({ dataSet: { notesView: '1' } } as Record<string, unknown>)
            : {})}
        >
          {emptySearch ? (
            <View style={styles.notesEmptyGlassCard}>
              <Text accessibilityLiveRegion="polite" style={styles.compactEmptyText}>
                {totalAllCount ? `当前分类没有匹配项，其他分类找到 ${totalAllCount} 条。` : '没有找到匹配项，试试更短的关键词。'}
              </Text>
              {totalAllCount > 0 ? (
                <GhostButton label="查看全部匹配项" onPress={() => setNoteView('all')} />
              ) : null}
            </View>
          ) : null}
          {showReviewSection ? (
            <View
              {...(Platform.OS === 'web' && !reduceMotion
                ? ({ dataSet: { notesCardEnter: '1' } } as Record<string, unknown>)
                : {})}
            >
              <ReviewSchedule
                due={reviewPlan.due}
                upcoming={reviewPlan.upcoming}
                today={todayDate}
                onOpen={(item) =>
                  router.push({ pathname: '/knowledge/[id]', params: { id: item.id } } as Href)
                }
                onQuiz={(item) => {
                  selectKnowledge(item.id);
                  router.push({ pathname: '/quiz', params: { kbId: item.id } } as Href);
                }}
                onSpeak={(item) => void handleOpenVoicePracticeForCard(item)}
              />
            </View>
          ) : null}

          {showNotesSection ? (
            <View style={styles.subSectionBlock}>
              <View style={styles.subSectionHead}>
                <Text style={styles.subSectionTitle} {...DAWN_SERIF_WEB_ATTR}>
                  划线笔记
                </Text>
                <Text style={styles.subSectionMeta}>
                  {readingNotes.length > 0 ? `${readingNotes.length} 条 · 按时间倒序` : '原文与想法'}
                </Text>
              </View>

              {readingNotes.length === 0 ? (
                <View
                  style={styles.notesEmptyGlassCard}
                  {...(Platform.OS === 'web' && !reduceMotion
                    ? ({ dataSet: { notesCardEnter: '1' } } as Record<string, unknown>)
                    : {})}
                >
                  <View style={styles.notesEmptyIconMedallion}>
                    <BookIcon size={16} color={activePalette.pine} />
                  </View>
                  <Text style={styles.compactEmptyText}>
                    在书里选一段话，记下你的想法。点这里的笔记，就能直接回到原文。
                  </Text>
                </View>
              ) : (
                <View style={styles.cardsStack}>
                  <NoteRows key={noteSearch} rows={readingNotes} label="划线笔记">{(note, idx) => {
                    const hlKey = note.highlight?.color ?? 'amber';
                    const hlHex = HIGHLIGHT_COLORS[hlKey]?.hex ?? HIGHLIGHT_COLORS.amber.hex;
                    const isJustUpdated = recentlyUpdatedNoteId === note.id;
                    const trimmedChapter = note.chapterTitle?.trim() ?? '';
                    const noteMetaLabel =
                      trimmedChapter && trimmedChapter !== note.bookTitle
                        ? `《${note.bookTitle}》 · ${trimmedChapter}`
                        : `《${note.bookTitle}》`;
                    const trimmedPassage = note.passage.trim();
                    const trimmedThought = note.note.trim();
                    const hasOriginal = Boolean(lookupSection(note.bookId, note.cardId));
                    const jump = () => openBookAtCard(note.bookId, note.cardId, {
                      noteId: trimmedPassage ? note.id : undefined,
                    });

                    return (
                      <View
                        key={note.id}
                        style={[
                          styles.noteGlassCard,
                          isJustUpdated && {
                            borderColor: hexToRgba(hlHex, isObsidianTheme ? 0.56 : 0.45),
                          },
                          Platform.OS === 'web' && !reduceMotion
                            ? ({ animationDelay: `${Math.min(idx, 6) * 55}ms` } as unknown as ViewStyle)
                            : undefined,
                        ]}
                        {...(Platform.OS === 'web'
                          ? ({
                              dataSet: {
                                notesCard: '1',
                                ...(!reduceMotion ? { notesCardEnter: '1' } : {}),
                                ...(isJustUpdated && !reduceMotion ? { notesUpdated: '1' } : {}),
                              },
                            } as Record<string, unknown>)
                          : {})}
                      >
                        {/* 顶部：真实荧光色点 + 书名章节 + 时间 */}
                        <View style={styles.noteHeaderRow}>
                          <View style={styles.noteMetaLead}>
                            <View
                              style={[
                                styles.noteColorDot,
                                {
                                  backgroundColor: hlHex,
                                  ...(Platform.OS === 'web'
                                    ? ({
                                        boxShadow: `0 0 8px ${hexToRgba(hlHex, isObsidianTheme ? 0.68 : 0.52)}`,
                                      } as unknown as ViewStyle)
                                    : {}),
                                },
                              ]}
                              {...(Platform.OS === 'web' && !reduceMotion
                                ? ({ dataSet: { notesDot: '1' } } as Record<string, unknown>)
                                : {})}
                            />
                            <Text style={styles.noteBookMeta} numberOfLines={1}>
                              {noteMetaLabel}
                            </Text>
                          </View>
                          <Text style={styles.noteTime}>
                            {formatShortDate(note.createdAt)}
                          </Text>
                        </View>

                        {/* 联动划线真色标的浅色冰玻原文条（点击直达原段落） */}
                        {trimmedPassage.length > 0 ? (
                          <Pressable
                            onPress={hasOriginal ? jump : undefined}
                            disabled={!hasOriginal}
                            accessibilityRole={hasOriginal ? 'button' : 'text'}
                            accessibilityLabel={hasOriginal ? `查看原文：《${note.bookTitle}》${trimmedChapter}` : trimmedPassage}
                            {...(Platform.OS === 'web'
                              ? ({ dataSet: { notesQuotePress: '1' } } as Record<string, unknown>)
                              : {})}
                            style={({ pressed }) => [
                              styles.noteQuoteStrip,
                              {
                                backgroundColor: hexToRgba(
                                  hlHex,
                                  isObsidianTheme ? 0.11 : 0.068
                                ),
                                borderColor: hexToRgba(
                                  hlHex,
                                  isObsidianTheme ? 0.22 : 0.15
                                ),
                              },
                              pressed && styles.pressed,
                            ]}
                          >
                            <View
                              style={[styles.noteQuoteBar, { backgroundColor: hlHex }]}
                              {...(Platform.OS === 'web'
                                ? ({ dataSet: { notesQuoteBar: '1' } } as Record<string, unknown>)
                                : {})}
                            />
                            <Text
                              style={styles.passageQuoteText}
                              numberOfLines={hasOriginal ? 3 : undefined}
                              {...DAWN_SERIF_WEB_ATTR}
                            >
                              {trimmedPassage}
                            </Text>
                          </Pressable>
                        ) : null}

                        {/* 用户的想法：醒目、清透、主墨色 */}
                        {trimmedThought.length > 0 ? (
                          <Text style={styles.noteBodyText}>{trimmedThought}</Text>
                        ) : null}

                        {/* 轻盈细线底栏：跳回原文 + 铅笔编辑 */}
                        <View style={styles.noteActionsRow}>
                          {hasOriginal ? (
                            <Pressable
                              onPress={jump}
                              accessibilityRole="button"
                              accessibilityLabel={`跳回《${note.bookTitle}》${trimmedChapter}`}
                              hitSlop={resolveTouchHitSlop(34)}
                              {...(Platform.OS === 'web'
                                ? ({ dataSet: { notesJump: '1' } } as Record<string, unknown>)
                                : {})}
                              style={({ pressed }) => [
                                styles.noteJumpBtn,
                                pressed && styles.tactilePressed,
                              ]}
                            >
                              <Text style={styles.noteJumpBtnText}>{trimmedPassage ? '跳回原文' : '打开本节'}</Text>
                              <View
                                {...(Platform.OS === 'web'
                                  ? ({ dataSet: { notesArrow: '1' } } as Record<string, unknown>)
                                  : {})}
                              >
                                <ChevronIcon
                                  size={12.5}
                                  color={activePalette.pine}
                                />
                              </View>
                            </Pressable>
                          ) : (
                            <Text style={styles.noteTime}>原文未在本机，摘录已保留</Text>
                          )}

                          <Pressable
                            onPress={() => setEditingNote(note)}
                            accessibilityRole="button"
                            accessibilityLabel="编辑这条划线笔记"
                            hitSlop={resolveTouchHitSlop(34)}
                            {...(Platform.OS === 'web'
                              ? ({ dataSet: { notesEdit: '1' } } as Record<string, unknown>)
                              : {})}
                            style={({ pressed }) => [
                              styles.noteEditBtn,
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            <View
                              {...(Platform.OS === 'web'
                                ? ({ dataSet: { notesPencil: '1' } } as Record<string, unknown>)
                                : {})}
                            >
                              <NoteEditGlyph
                                size={12.5}
                                color={activePalette.muted}
                              />
                            </View>
                            <Text style={styles.noteEditText}>编辑</Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  }}</NoteRows>
                </View>
              )}
            </View>
          ) : null}

          {showBookmarksSection ? (
            <View style={styles.subSectionBlock}>
              <View style={styles.subSectionHead}>
                <Text style={styles.subSectionTitle} {...DAWN_SERIF_WEB_ATTR}>
                  章节书签
                </Text>
                <Text style={styles.subSectionMeta}>
                  已收藏 {resolvedBookmarks.length} 处
                </Text>
              </View>

              {resolvedBookmarks.length === 0 ? (
                <View
                  style={styles.notesEmptyGlassCard}
                  {...(Platform.OS === 'web' && !reduceMotion
                    ? ({ dataSet: { notesCardEnter: '1' } } as Record<string, unknown>)
                    : {})}
                >
                  <View style={styles.bookmarkMedallion}>
                    <BookmarkIcon
                      size={15}
                      filled
                      color={isObsidianTheme ? '#F4C078' : '#C86D24'}
                    />
                  </View>
                  <Text style={styles.compactEmptyText}>
                    暂无章节书签，阅读时点击右上角书签图标即可标记重点小节。
                  </Text>
                </View>
              ) : (
                <View
                  style={[
                    styles.bookmarkGlassCard,
                    Platform.OS === 'web' && !reduceMotion
                      ? ({
                          animationDelay: `${Math.min(readingNotes.length, 4) * 50 + 40}ms`,
                        } as unknown as ViewStyle)
                      : undefined,
                  ]}
                  {...(Platform.OS === 'web'
                    ? ({
                        dataSet: {
                          notesCard: '1',
                          ...(!reduceMotion ? { notesCardEnter: '1' } : {}),
                        },
                      } as Record<string, unknown>)
                    : {})}
                >
                  <NoteRows key={noteSearch} rows={resolvedBookmarks} label="书签">{(bm, idx) => {
                    const bmChapter = bm.chapterTitle?.trim() ?? '';
                    const bmSection = bm.sectionTitle?.trim() ?? '';
                    const showBmChapter =
                      Boolean(bmChapter) &&
                      bmChapter !== bmSection &&
                      bmChapter !== '章节书签';
                    const bmSubtitle = showBmChapter
                      ? `《${bm.bookTitle}》 · ${bmChapter}`
                      : `《${bm.bookTitle}》`;
                    return (
                      <View
                        key={bm.key}
                        style={[styles.bookmarkRow, idx > 0 && styles.listRowBorder]}
                      >
                        <Pressable
                          onPress={() => openBookAtCard(bm.bookId, bm.cardId)}
                          accessibilityRole="button"
                          accessibilityLabel={`打开书签：《${bm.bookTitle}》${bm.sectionTitle}`}
                          {...(Platform.OS === 'web'
                            ? ({ dataSet: { notesBmRow: '1' } } as Record<string, unknown>)
                            : {})}
                          style={({ pressed }) => [
                            styles.bookmarkRowMain,
                            pressed && styles.pressed,
                          ]}
                        >
                          <View
                            style={styles.bookmarkMedallion}
                            {...(Platform.OS === 'web'
                              ? ({ dataSet: { notesBmBadge: '1' } } as Record<string, unknown>)
                              : {})}
                          >
                            <BookmarkIcon
                              size={15}
                              filled
                              color={isObsidianTheme ? '#F4C078' : '#C86D24'}
                            />
                          </View>
                          <View style={styles.listRowCopy}>
                            <Text style={styles.listRowTitle} numberOfLines={1}>
                              {bm.sectionTitle}
                            </Text>
                            <Text style={styles.listRowSub} numberOfLines={1}>
                              {bmSubtitle}
                            </Text>
                          </View>
                        </Pressable>

                        <Pressable
                          onPress={() =>
                            void toggleBookCardBookmark(bm.bookId, bm.cardId, false).catch(() => undefined)
                          }
                          accessibilityRole="button"
                          accessibilityLabel={`取消《${bm.bookTitle}》书签`}
                          hitSlop={resolveTouchHitSlop(32)}
                          {...(Platform.OS === 'web'
                            ? ({ dataSet: { notesRemove: '1' } } as Record<string, unknown>)
                            : {})}
                          style={({ pressed }) => [
                            styles.inlineRemoveBtn,
                            pressed && styles.tactilePressed,
                          ]}
                        >
                          <Text style={styles.inlineRemoveText}>移除</Text>
                        </Pressable>
                      </View>
                    );
                  }}</NoteRows>
                </View>
              )}
            </View>
          ) : null}

          {showSavedSection ? (
            <View style={styles.subSectionBlock}>
              <View style={styles.subSectionHead}>
                <Text style={styles.subSectionTitle} {...DAWN_SERIF_WEB_ATTR}>
                  AI 收藏
                </Text>
                <Text style={styles.subSectionMeta}>
                  {favoriteReplies.length > 0
                    ? `${favoriteReplies.length} 条金句示范`
                    : '喜欢的回复和示范'}
                </Text>
              </View>

              {favoriteReplies.length === 0 ? (
                <View
                  style={styles.notesEmptyGlassCard}
                  {...(Platform.OS === 'web' && !reduceMotion
                    ? ({ dataSet: { notesCardEnter: '1' } } as Record<string, unknown>)
                    : {})}
                >
                  <View style={styles.notesEmptyIconMedallion}>
                    <SparkIcon size={15} color={activePalette.pine} />
                  </View>
                  <Text style={styles.compactEmptyText}>
                    在对话或复盘中点收藏，就能把喜欢的表达留在这里。
                  </Text>
                </View>
              ) : (
                <View style={styles.cardsStack}>
                  <NoteRows key={noteSearch} rows={favoriteReplies} label="收藏">{(fav, idx) => {
                    const sourceLabel = favoriteSourceName(fav.source);
                    const isAdvisor = fav.source === 'advisor';
                    return (
                      <View
                        key={fav.id}
                        style={[
                          styles.noteGlassCard,
                          Platform.OS === 'web' && !reduceMotion
                            ? ({
                                animationDelay: `${Math.min(idx, 6) * 55 + 40}ms`,
                              } as unknown as ViewStyle)
                            : undefined,
                        ]}
                        {...(Platform.OS === 'web'
                          ? ({
                              dataSet: {
                                notesCard: '1',
                                ...(!reduceMotion ? { notesCardEnter: '1' } : {}),
                              },
                            } as Record<string, unknown>)
                          : {})}
                      >
                        <View style={styles.noteHeaderRow}>
                          <View
                            style={[
                              styles.favSourceChip,
                              isAdvisor && styles.favSourceChipWarm,
                            ]}
                          >
                            <SparkIcon
                              size={11}
                              color={
                                isAdvisor
                                  ? isObsidianTheme
                                    ? '#F4C078'
                                    : '#B44F22'
                                  : isObsidianTheme
                                    ? '#6FF0BC'
                                    : activePalette.pine
                              }
                            />
                            <Text
                              style={[
                                styles.favSourceChipText,
                                isAdvisor && styles.favSourceChipTextWarm,
                              ]}
                              numberOfLines={1}
                            >
                              {fav.topicLabel ? `${sourceLabel} · ${fav.topicLabel}` : sourceLabel}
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
                            hitSlop={resolveTouchHitSlop(34)}
                            {...(Platform.OS === 'web'
                              ? ({ dataSet: { notesJump: '1' } } as Record<string, unknown>)
                              : {})}
                            style={({ pressed }) => [
                              styles.noteJumpBtn,
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            <CopyIcon
                              size={12.5}
                              color={activePalette.pine}
                            />
                            <Text style={styles.noteJumpBtnText}>复制表达</Text>
                          </Pressable>

                          <Pressable
                            onPress={() => removeFavoriteReply(fav.id)}
                            accessibilityRole="button"
                            accessibilityLabel="移除这条收藏回复"
                            hitSlop={resolveTouchHitSlop(34)}
                            {...(Platform.OS === 'web'
                              ? ({ dataSet: { notesRemove: '1' } } as Record<string, unknown>)
                              : {})}
                            style={({ pressed }) => [
                              styles.inlineRemoveBtn,
                              pressed && styles.tactilePressed,
                            ]}
                          >
                            <Text style={styles.inlineRemoveText}>移除</Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  }}</NoteRows>
                </View>
              )}
            </View>
          ) : null}
        </Animated.View>
      </View>
    );
  };

  const renderGuidesTab = () => (
    <PracticeStudioView
      subTab={guidesSubTab}
      onChangeSubTab={setGuidesSubTab}
      primaryCard={primaryGuideQuizCard}
      quizCards={quizCandidateCards}
      resolveQuizMeta={(item) =>
        getFirstQuizPreviewMeta(item.id, { attemptIndex: 0 }) ??
        resolveFirstQuizQuestionMeta(item, { attemptIndex: 0 })
      }
      shuffling={shufflingStudy}
      onShuffleTopic={() => {
        if (shufflingStudy) return;
        setShufflingStudy(true);
        void shuffleTodayStudyCard().finally(() => {
          setShufflingStudy(false);
        });
      }}
      onVoicePractice={(item) => void handleOpenVoicePracticeForCard(item)}
      onTextQuiz={(item) => {
        selectKnowledge(item.id);
        router.push({
          pathname: '/quiz',
          params: { kbId: item.id },
        } as unknown as Href);
      }}
      onOpenImport={handleOpenImportModal}
      onOpenStore={() => router.navigate('/(tabs)/store' as Href)}
      scenarios={SCENARIOS}
      scenarioProgressMap={scenarioProgressMap}
      onOpenScenario={(sc) => router.push(`/scenario/${sc.id}` as Href)}
    />
  );

  const heroAuraRgba = activeHeroBook
    ? hexToRgba(activeHeroBook.coverColor, 0.12)
    : tint(activePalette.pine, 0.11);

  return (
    <View style={[styles.root, { backgroundColor: activePalette.canvas }]}>
      {/* 3B1 随在读书变幻的朝霞氛围光晕 / 暗夜琉璃氛围层 */}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          Platform.OS === 'web'
            ? ({
                backgroundImage: activePalette.preset !== 'classic' ? pageGlow(activePalette) : isObsidianTheme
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

      <View style={styles.surfaceDepthWrap}>
        <ScreenShell
          safeEdges={isWide ? ['left', 'right'] : ['top', 'left', 'right']}
          style={styles.shellBg}
          rows={mainTab === 'shelf' && allUserBooks.length > 0 ? {
            count: shelfSlotRows.length, render: renderShelfRow, testID: 'shelf-ledge-grid',
            grid: { columns: shelfColumns, itemCount: shelfLedgeSlots.length },
          } : undefined}
          contentContainerStyle={[styles.shellContent, { paddingBottom: tabInset }]}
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
              <View style={[styles.bookCountPill, width < 350 && !isCompletelyEmptyShelf && { display: 'none' }]}>
                <Text style={styles.bookCountPillText}>
                  {userBooks.length + totalFollowedComicsCount} 本
                </Text>
              </View>
            </View>

            <View style={styles.topBarActions}>
              {!shelfManageMode && <DownloadShortcut compact={width < 430 && !isCompletelyEmptyShelf &&
                (width < 350 || userBooks.length > 0 || hiddenUserBooksCount > 0)} />}
              {mainTab === 'shelf' &&
              (shelfManageMode || userBooks.length > 0 || hiddenUserBooksCount > 0) ? (
                <Pressable
                  onPress={() => {
                    if (shelfManageMode) setSelectedManageBookIds([]);
                    setShelfManageMode(!shelfManageMode);
                  }}
                  hitSlop={resolveTouchHitSlop(36)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: shelfManageMode }}
                  accessibilityLabel={
                    shelfManageMode ? '完成书架管理' : '管理书架'
                  }
                  {...(Platform.OS === 'web'
                    ? ({ dataSet: { dawn3b1Cta: '1' } } as Record<string, unknown>)
                    : {})}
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
                  {...(Platform.OS === 'web'
                    ? ({ dataSet: { dawn3b1Cta: '1' } } as Record<string, unknown>)
                    : {})}
                  style={({ pressed }) => [
                    styles.headerImportPrimaryBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <PlusIcon size={12.5} color={isObsidianTheme ? '#081C14' : '#FFFFFF'} />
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
            {...shelfTrackProps}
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
                  aria-selected={active}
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

          <View
            key={`tab-pane-${mainTab}`}
            {...(Platform.OS === 'web' && !reduceMotion
              ? ({ dataSet: { dawn3b1TabBody: '1' } } as Record<string, unknown>)
              : {})}
          >
            {mainTab === 'shelf'
              ? renderShelfTab()
              : mainTab === 'notes'
                ? renderNotesTab()
                : renderGuidesTab()}
          </View>
        </ScreenShell>
      </View>

      {editingNote ? (
        <ReadingNoteEditor
          key={editingNote.id}
          item={editingNote}
          onClose={() => {
            const editedId = editingNote.id;
            setEditingNote(null);
            setRecentlyUpdatedNoteId(editedId);
            if (noteUpdatedTimerRef.current) {
              clearTimeout(noteUpdatedTimerRef.current);
            }
            noteUpdatedTimerRef.current = setTimeout(() => {
              setRecentlyUpdatedNoteId(null);
            }, 950);
          }}
        />
      ) : null}

      {/* 批量彻底删除二次确认弹窗 */}
      <SheetModal
        visible={batchDeleteOpen && selectedManageBooks.length > 0}
        onClose={() => !batchDeleting && setBatchDeleteOpen(false)}
        title={`彻底删除选中的 ${selectedManageBooks.length} 本书？`}
        subtitle="删除后无法撤销"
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
                  : `删除 ${selectedManageBooks.length} 本`}
              </Text>
            </Pressable>
          </View>
        }
      >
        {(() => {
          if (!batchDeleteOpen) return null;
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
                将删除 {titlesSummary} 的本机正文（{totalChapters} 章，{totalCards} 节）、阅读进度、书签和封面缓存。
              </Text>
              <Text style={{ fontSize: 13, lineHeight: 20, color: activePalette.muted }}>
                重新阅读需再次导入或下载。在线图书能否重新下载取决于书源。
              </Text>
              {batchNoteCount > 0 ? (
                <Pressable
                  onPress={() => setBatchDeleteNotes((prev) => !prev)}
                  disabled={batchDeleting}
                  accessibilityRole="checkbox"
                  aria-checked={batchDeleteNotes}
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
                    同时删除这 {selectedManageBooks.length} 本书的 {batchNoteCount} 条划线笔记
                    {batchDeleteNotes ? '。取消勾选可保留笔记。' : '（已取消，仍可在「笔记」中查看和编辑）'}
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
                ? `${actionMenuBook.categoryLabel} · ${actionMenuBook.chapters.length} 章 · ${bookStatus(actionMenuBook).label}`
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
                重新阅读需再次导入或下载。在线图书能否重新下载取决于书源。
              </Text>
              {bookNoteCount > 0 ? (
                <Pressable
                  onPress={() => setDeleteBookNotes((prev) => !prev)}
                  disabled={deletingBook}
                  accessibilityRole="checkbox"
                  aria-checked={deleteBookNotes}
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
                    同时删除本书的 {bookNoteCount} 条划线笔记
                    {deleteBookNotes ? '。取消勾选可保留笔记。' : '（已取消，仍可在「笔记」中查看和编辑）'}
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
        scrollRef={importScrollRef}
        keepHeightOnFilter={directoryOpen}
        onClose={handleCloseImportModal}
        title={
          directoryOpen ? '核对章节' : previewing ? '正在本机预览' : importedSuccess
            ? '已加入书架'
            : importPreview
              ? `识别 ${importPreview.totalRealChapters} 章 · ${importPreview.cards.length} 节`
              : '导入图书或笔记'
        }
        subtitle={
          directoryOpen ? (skipDuplicates && duplicateCount
            ? `将跳过 ${duplicateCount} 节重复内容，保留 ${willImportCount} 节。`
            : `将保留全部 ${willImportCount} 节。点选章节可查看正文。`)
            : previewing ? '停止后可修改信息并重新预览。' : importedSuccess
            ? undefined
            : importPreview
              ? importPreview.textEncoding && importPreview.requiresLocalReview
                ? '有些字符无法识别。请核对正文或切换编码。'
                : previewHasAnyRiskOrWarning
                ? '有些内容可能缺失，请核对下方提示。'
                : '预览在本机完成。长章节会分成几个小节。'
              : importSourceMode === 'file'
                ? '支持 EPUB、PDF、DOCX、Markdown 和 TXT。'
                : '可粘贴整章、摘录或读书笔记。'
        }
        footer={
          directoryOpen ? (
            <SecondaryButton label="返回预览" onPress={handleCloseImportModal} />
          ) : previewing ? (
            <SecondaryButton label="停止预览" onPress={handleCloseImportModal} />
          ) : importedSuccess ? (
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
                disabled={committing && !importingOnline}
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
                disabled={committing || (!matchedEdition && !willImportCount)}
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
                disabled={pickingFile}
                onPress={handleCloseImportModal}
              />
              <PrimaryButton
                label={importSourceMode === 'file' && !pickedLocalFile ? '选择文件' : '预览章节'}
                icon={<SparkIcon size={16} color="#FFFFFF" />}
                fullWidth={false}
                style={styles.modalConfirmBtn}
                disabled={pickingFile || (importSourceMode === 'paste' && !importRawText.trim())}
                onPress={() => void handleGeneratePreview()}
              />
            </View>
          )
        }
      >
        {directoryOpen ? (
          <ImportDirectory
            chapters={previewChapterGroups}
            retained={retained}
            skipDuplicates={skipDuplicates}
            onPageChange={() => importScrollRef.current?.scrollTo({ y:0, animated:false })}
          />
        ) : previewing ? (
          <View style={styles.previewLoadingRow} accessibilityLiveRegion="polite">
            <ActivityIndicator size="small" color={activePalette.pine} />
            <Text style={styles.previewLoadingText}>{previewStatus}</Text>
          </View>
        ) : importedSuccess ? (
          <View style={[styles.importSuccessWrap, horizontalImportSummary && styles.importSuccessRow]}>
            <BookCover
              size={height < 500 ? 'sm' : height < 650 ? 'md' : 'lg'}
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
            <View style={[styles.importSummaryCopy, horizontalImportSummary && { flex: 1 }]}>
              <Text style={styles.importSuccessTitle}>
                《{importedSuccess.bookTitle}》
              </Text>
              <Text style={styles.importSuccessMeta}>
                已入架 {importedSuccess.savedChapters} 章 · {importedSuccess.createdCount} 节
                {importedSuccess.skippedCount > 0
                  ? `（已跳过 ${importedSuccess.skippedCount} 节重复内容）`
                  : ''}
              </Text>
              <Badge
                label={importedSuccess.localOnly ? '已存到本机' : 'AI 要点已保存 · 仍受本机保护'}
                tone="sage"
                style={{ alignSelf: 'center' }}
              />
              <BrowserShellNotice />
            </View>
          </View>
        ) : !importPreview ? (
          <View style={styles.importFormStack}>
            {/* 来源模式切换：上传本地电子书 vs 粘贴读书笔记 */}
            <View accessibilityRole="tablist" accessibilityLabel="导入方式" style={styles.importModeRow}>
              <Pressable
                accessibilityRole="tab"
                aria-selected={importSourceMode === 'file'}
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
                accessibilityRole="tab"
                aria-selected={importSourceMode === 'paste'}
                accessibilityLabel="粘贴文字或读书笔记"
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
                  粘贴文字
                </Text>
              </Pressable>
            </View>

            {importSourceMode === 'file' ? (
              (pickedLocalFile || pickingFile || pickerNotice) ? <View style={styles.uploadBox}>
                {pickedLocalFile || pickingFile ? (
                  <SecondaryButton
                    label={
                      pickingFile
                        ? '正在读取文件…'
                        : `重新选择文件（当前：${pickedLocalFile!.fileName}）`
                    }
                    icon={<BookIcon size={16} color={activePalette.pine} />}
                    loading={pickingFile}
                    onPress={() => void handlePickLocalFile()}
                  />
                ) : null}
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
              </View> : null
            ) : (
              <View style={styles.formField}>
                <Text style={styles.formLabel}>正文内容</Text>
                <TextInput
                  accessibilityLabel="电子书正文或读书摘录"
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
                accessibilityLabel="书名，留空自动识别"
                value={importTitle}
                onChangeText={value => { customTitle.current = !!value.trim(); setImportTitle(value); }}
                placeholder="例如：非暴力沟通 / 掌控谈话"
                placeholderTextColor={activePalette.subtle}
                style={styles.textInput}
              />
            </View>

            <View style={styles.formField}>
              <Text style={styles.formLabel}>作者（选填）</Text>
              <TextInput
                accessibilityLabel="作者，选填"
                value={importAuthor}
                onChangeText={setImportAuthor}
                placeholder="例如：马歇尔·卢森堡"
                placeholderTextColor={activePalette.subtle}
                style={styles.textInput}
              />
            </View>

            <View style={styles.formField}>
              <Text style={styles.formLabel}>无图书封配色{manualColor ? '' : ' · 已按书架搭配'}</Text>
              <View accessibilityRole="radiogroup" accessibilityLabel="书封配色" style={styles.coverPaletteRow}>
                {BOOK_COVER_PALETTE.map((opt) => {
                  const selected =
                    importCoverColor.toLowerCase() ===
                    opt.coverColor.toLowerCase();
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityLabel={'选用' + opt.label + '书封'}
                      onPress={() => setManualColor(opt.coverColor)}
                      accessibilityRole="radio"
                      aria-checked={selected}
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
                <Pressable accessibilityRole="button" accessibilityLabel="核对目录与正文"
                  style={styles.previewStatsBadge} disabled={committing} onPress={() => setDirectoryOpen(true)}>
                  <Text style={styles.previewStatsBadgeText}>核对目录与正文</Text>
                  <ChevronIcon size={12} color={activePalette.pine} />
                </Pressable>
              </View>
            </View>

            {pickedLocalFile && importPreview.textEncoding ? (
              <View style={styles.previewModeCard}>
                <View style={styles.encodingHeader}>
                  <Text style={[styles.previewStatsBadgeText, { flex: 1 }]} accessibilityLiveRegion="polite">
                    正文预览 · {BOOK_TEXT_ENCODINGS[importPreview.textEncoding]}
                  </Text>
                  <Pressable accessibilityRole="button" aria-expanded={encodingOpen} accessibilityState={{ expanded: encodingOpen }}
                    disabled={previewing || committing} style={styles.encodingButton}
                    onPress={() => setEncodingOpen(open => !open)}>
                    <Text style={styles.previewStatsBadgeText}>{encodingOpen ? '收起' : '切换编码'}</Text>
                  </Pressable>
                </View>
                <Text style={styles.encodingText} testID="import-text-sample" selectable numberOfLines={encodingOpen ? 6 : 2}>
                  {textSample}
                </Text>
                {encodingOpen ? (
                  <View style={styles.previewModeRow} accessibilityRole="radiogroup" accessibilityLabel="文件编码">
                    {[undefined, ...(Object.keys(BOOK_TEXT_ENCODINGS) as BookTextEncoding[])].map(codec => {
                      const selected = pickedLocalFile.textEncoding === codec;
                      const label = codec ? BOOK_TEXT_ENCODINGS[codec] : '自动识别';
                      return (
                        <Pressable key={codec ?? 'auto'} accessibilityRole="radio" accessibilityLabel={label}
                          aria-checked={selected} accessibilityState={{ checked: selected }} disabled={previewing || committing}
                          onPress={() => changeTextEncoding(codec)}
                          style={[styles.dimChip, { minHeight: 42 }, selected && styles.dimChipActive]}>
                          <Text style={[styles.dimChipText, selected && styles.dimChipTextActive]}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            ) : null}

            <View style={styles.previewModeCard}>
              <View style={styles.previewModeRow}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityLabel="仅本机阅读"
                  aria-checked={localOnly}
                  onPress={() => { setLocalOnly(true); setRefineError(''); }}
                  disabled={previewing || committing}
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
                    aria-checked={!localOnly}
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
                  <Text style={styles.dupLabel}>跳过重复小节</Text>
                  <SwitchControl
                    accessibilityLabel="跳过重复小节"
                    value={skipDuplicates}
                    disabled={previewing || committing}
                    onValueChange={setSkipDuplicates}
                    trackColor={{
                      false: colors.border.subtle,
                      true: activePalette.primarySolid,
                    }}
                    thumbColor="#FFFFFF"
                  />
                </View>
              </View>
            ) : null}

            <View style={styles.chapterPreviewList}>
              {previewChapterGroups.slice(0, 4).map((group) => (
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
                    <Badge label={chapterDisposition(group, skipDuplicates)} tone="neutral" />
                  </View>
                </View>
              ))}
              <GhostButton label={`查看全部 ${previewChapterGroups.length} 章`} disabled={committing}
                onPress={() => setDirectoryOpen(true)} />
            </View>
          </View>
        )}
      </SheetModal>

      {/* 在线追漫阅读器：从书架「在线追漫」卡片直接秒开续读（按需懒加载） */}
      {onlineComicSession !== null ? (
        <React.Suspense fallback={null}>
          <LazyOnlineComicReader
            visible
            book={onlineComicSession.book}
            source={
              bookSources.find((s) => s.id === onlineComicSession.sourceId) ?? null
            }
            catalog={
              bookSourceCatalogs[onlineComicSession.sourceId]?.catalog ?? null
            }
            initialChapterIndex={onlineComicSession.initialChapterIndex ?? 0}
            initialChapterId={onlineComicSession.initialChapterId}
            initialPageIndex={onlineComicSession.initialPageIndex ?? 0}
            followed={Boolean(
              comicWatchHistory.find(
                (rec) =>
                  rec.key ===
                  `${onlineComicSession.sourceId}::${onlineComicSession.book.id}`
              )?.followed
            )}
            onToggleFollow={() => {
              const { book, sourceId } = onlineComicSession;
              const catalog = bookSourceCatalogs[sourceId]?.catalog ?? null;
              const updated = toggleComicFollow({
                sourceId,
                bookId: book.id,
                title: book.title,
                author: book.author,
                coverUrl: book.coverUrl ?? null,
                protocol: catalog?.protocol,
                comicReadingHint: book.comicReadingHint,
                downloadUrl: book.downloadUrl,
              });
              setComicWatchHistory(loadComicWatchHistory());
              showToast(
                updated.followed ? `已追漫《${book.title}》` : `已取消追漫《${book.title}》`,
                'info'
              );
            }}
            onSaveProgress={handleSaveOnlineComicProgress}
            onClose={() => {
              setComicWatchHistory(loadComicWatchHistory());
              setOnlineComicSession(null);
            }}
          />
        </React.Suspense>
      ) : null}

      {localSelection && <OfflineViewer session={localSelection} onClose={() => {
        setLocalSelection(undefined);
        setComicWatchHistory(loadComicWatchHistory());
        setVideoWatchHistory(loadVideoWatchHistory());
        setMediaFavorites(loadMediaFavorites());
      }} />}

      {/* 书架直达播放：已追短剧打开全屏沉浸播放器，已收藏影视打开剧院详情播放器（按需懒加载） */}
      {shelfMediaSession?.kind === 'drama' ? (
        <React.Suspense fallback={null}>
          <LazyShortDramaPlayerSheet
            visible
            video={shelfMediaSession.video}
            sourceName={shelfMediaSession.sourceName}
            sourceId={shelfMediaSession.sourceId}
            enforceHd={false}
            watchRecord={
              videoWatchHistory.find(
                (rec) =>
                  rec.key === `${shelfMediaSession.sourceId}::${shelfMediaSession.video.id}`
              ) ?? null
            }
            onSaveWatchProgress={handleSaveShelfVideoProgress}
            onUpdateSeriesPrefs={handleUpdateShelfVideoSeriesPrefs}
            onFavoriteChange={() => setMediaFavorites(loadMediaFavorites())}
            onClose={closeShelfMedia}
          />
        </React.Suspense>
      ) : null}

      {shelfMediaSession?.kind === 'video' ? (
        <React.Suspense fallback={null}>
          <LazyVideoDetailSheet
            visible
            video={shelfMediaSession.video}
            sourceName={shelfMediaSession.sourceName}
            sourceId={shelfMediaSession.sourceId}
            enforceHd={false}
            watchRecord={
              videoWatchHistory.find(
                (rec) =>
                  rec.key === `${shelfMediaSession.sourceId}::${shelfMediaSession.video.id}`
              ) ?? null
            }
            onSaveWatchProgress={handleSaveShelfVideoProgress}
            onUpdateSeriesPrefs={handleUpdateShelfVideoSeriesPrefs}
            onFavoriteChange={() => setMediaFavorites(loadMediaFavorites())}
            onClose={closeShelfMedia}
          />
        </React.Suspense>
      ) : null}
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
  const pineSolid = palette.primarySolid;
  const warmAccent = isDark ? palette.warm : palette.warmDeep;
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
    shellBg: {
      backgroundColor: 'transparent',
    },
    shellContent: {
      paddingTop: 4,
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
      minHeight: 36,
      paddingHorizontal: 13,
      paddingVertical: 6,
      borderRadius: 18,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.84)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : tint(palette.pine, 0.12),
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
      minHeight: 36,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingHorizontal: 13,
      paddingVertical: 6,
      borderRadius: 18,
      backgroundColor: isDark ? palette.pine : pineSolid,
      flexShrink: 0,
      ...(Platform.OS === 'web'
        ? ({ boxShadow: isDark ? '0 5px 14px rgba(53,211,148,0.26)' : '0 5px 14px rgba(25,94,71,0.22)' } as unknown as ViewStyle)
        : {}),
    },
    headerImportPrimaryText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: isDark ? '#081C14' : '#FFFFFF',
    },

    // 方案 A · 轻透冰玻 3 段滑块
    segmentWrap: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : tint(palette.pine, 0.06),
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : tint(palette.pine, 0.10),
      borderRadius: 16,
      padding: 3,
      marginBottom: 14,
    },
    segmentSlidingThumb: {
      position: 'absolute',
      top: 3,
      bottom: 3,
      left: 3,
      borderRadius: 13,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.13)' : '#FFFFFF',
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : 'transparent',
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 4px 12px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.16)'
              : '0 3px 10px rgba(24,36,30,0.07), 0 1px 2px rgba(24,36,30,0.04)',
          } as unknown as ViewStyle)
        : {
            shadowColor: '#18241E',
            shadowOpacity: isDark ? 0.28 : 0.08,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          }),
    },
    segmentBtn: {
      flex: 1,
      minHeight: 34,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      paddingVertical: 6,
      paddingHorizontal: 8,
      borderRadius: 13,
      zIndex: 1,
    },
    segmentLabel: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    segmentLabelActive: {
      color: palette.pine,
      fontWeight: '700',
    },
    segmentCountInline: {
      fontSize: 11.5,
      fontWeight: '600',
      color: palette.subtle,
      fontVariant: ['tabular-nums'],
    },
    segmentCountInlineActive: {
      color: palette.pine,
      opacity: 0.92,
    },

    sectionStack: {
      gap: 14,
      paddingBottom: 16,
    },

    // 方案 A · 清透冰玻「正在精读」主卡
    heroReadingCard: {
      minHeight: 158,
      justifyContent: 'center',
      backgroundColor: palette.preset !== 'classic' ? palette.surfaceElevated : isDark ? 'rgba(28, 34, 31, 0.92)' : 'rgba(254, 252, 247, 0.94)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : tint(palette.pine, 0.12),
      borderRadius: 20,
      padding: 15,
      position: 'relative',
      overflow: 'hidden',
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: isDark
              ? 'linear-gradient(180deg, rgba(31,38,35,0.92) 0%, rgba(23,29,26,0.96) 100%)'
              : 'linear-gradient(180deg, rgba(255,253,249,0.94) 0%, rgba(249,246,238,0.97) 100%)',
            backdropFilter: 'blur(22px) saturate(148%)',
            WebkitBackdropFilter: 'blur(22px) saturate(148%)',
            boxShadow: isDark
              ? '0 14px 34px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.10)'
              : '0 10px 26px rgba(24, 36, 28, 0.07), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
          } as unknown as ViewStyle)
        : glassShadow),
    },
    heroSheenOverlay: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: '42%',
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: isDark
              ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.07), transparent)'
              : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.44), transparent)',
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
      width: 6.5,
      height: 6.5,
      borderRadius: 3.5,
      backgroundColor: palette.pine,
    },
    heroLiveKickerText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: palette.pine,
    },
    heroPctText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: palette.muted,
      fontVariant: ['tabular-nums'],
    },
    heroBookTitle: {
      fontSize: 16.5,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 22,
    },
    heroChapterText: {
      fontSize: 12.5,
      lineHeight: 19,
      color: palette.muted,
    },
    heroProgressTrack: {
      height: 5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(25,94,71,0.10)',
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
      minWidth: 84,
      maxWidth: 156,
      flex: 1.15,
      paddingHorizontal: 14,
      borderRadius: radius.pill,
      backgroundColor: isDark ? palette.pine : pineSolid,
      alignItems: 'center',
      justifyContent: 'center',
      ...(Platform.OS === 'web'
        ? ({ boxShadow: isDark ? '0 6px 16px rgba(53,211,148,0.26)' : '0 6px 14px rgba(25,94,71,0.22)' } as unknown as ViewStyle)
        : {}),
    },
    heroReadBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: isDark ? '#081C14' : '#FFFFFF',
    },
    heroSpeakBtn: {
      minHeight: 44,
      minWidth: 84,
      paddingHorizontal: 14,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(232, 150, 59, 0.16)' : 'rgba(217, 119, 66, 0.11)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(244, 192, 120, 0.24)' : 'rgba(180, 79, 34, 0.18)',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      flexShrink: 0,
    },
    heroSpeakBtnText: {
      fontSize: 12.5,
      fontWeight: '700',
      color: isDark ? '#F4C078' : '#B44F22',
    },

    // 轻排序条 + 去书城 ›
    shelfToolbarRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 2,
      paddingTop: 2,
    },
    sortScrollFlex: {
      flex: 1,
      minWidth: 0,
    },
    sortPillRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingVertical: 2,
    },
    sortPill: {
      minHeight: 30,
      justifyContent: 'center',
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: radius.pill,
      backgroundColor: 'transparent',
    },
    sortPillActive: {
      backgroundColor: isDark ? palette.pine : pineSolid,
    },
    sortPillText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    sortPillTextActive: {
      color: isDark ? '#081C14' : '#FFFFFF',
      fontWeight: '700',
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
    shelfLedgeGroup: {
      paddingBottom: 16,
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
      height: 8,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.09)' : '#E5DCCB',
      marginTop: 0,
    },
    shelfAddBookCard: {
      width: 74,
      height: 102,
      borderRadius: 10,
      borderWidth: 1.25,
      borderStyle: 'dashed',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 6,
    },
    shelfAddBookCardStore: {
      borderColor: isDark ? tint(palette.pine, 0.30) : tint(palette.pine, 0.26),
      backgroundColor: isDark ? tint(palette.pine, 0.06) : tint(palette.pine, 0.038),
    },
    shelfAddBookCardImport: {
      borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(27, 38, 33, 0.17)',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(255, 255, 255, 0.62)',
    },
    shelfAddIconBadge: {
      width: 28,
      height: 28,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
    },
    shelfAddIconBadgeStore: {
      backgroundColor: isDark ? tint(palette.pine, 0.16) : tint(palette.pine, 0.10),
    },
    shelfAddIconBadgeImport: {
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.06)',
    },
    shelfAddBookCaption: {
      fontSize: 11,
      fontWeight: '700',
      textAlign: 'center',
    },
    shelfSlotLabelTitle: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
      textAlign: 'center',
    },
    shelfSlotLabelSub: {
      fontSize: 11,
      color: palette.subtle,
      textAlign: 'center',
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
      lineHeight: 16.5,
      minHeight: 33,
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

    // 方案 A · 笔记页：清透冰玻筛选微胶囊 + 真色标书摘卡流
    notesFilterRail: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingVertical: 2,
      paddingHorizontal: 16,
    },
    notesFilterChip: {
      minHeight: 34,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 13,
      paddingVertical: 6,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(255, 253, 249, 0.86)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : tint(palette.pine, 0.11),
      ...(Platform.OS === 'web'
        ? ({
            backdropFilter: 'blur(14px) saturate(145%)',
            WebkitBackdropFilter: 'blur(14px) saturate(145%)',
            boxShadow: isDark
              ? '0 3px 10px rgba(0, 0, 0, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.08)'
              : '0 2px 8px rgba(24, 36, 30, 0.035), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
          } as unknown as ViewStyle)
        : {}),
    },
    notesFilterChipActive: {
      backgroundColor: isDark ? palette.pine : pineSolid,
      borderColor: isDark ? palette.pine : pineSolid,
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? '0 5px 14px rgba(53, 211, 148, 0.28)'
              : '0 5px 14px rgba(25, 94, 71, 0.22)',
          } as unknown as ViewStyle)
        : {
            shadowColor: palette.primarySolid,
            shadowOpacity: 0.2,
            shadowRadius: 6,
            shadowOffset: { width: 0, height: 2 },
            elevation: 2,
          }),
    },
    notesFilterChipText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    notesFilterChipTextActive: {
      color: isDark ? '#081C14' : '#FFFFFF',
      fontWeight: '700',
    },
    notesFilterChipCount: {
      fontSize: 11.5,
      fontWeight: '600',
      color: palette.muted,
      fontVariant: ['tabular-nums'],
    },
    notesFilterChipCountActive: {
      color: isDark ? '#081C14' : '#FFFFFF',
    },
    notesWarmPulseDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: '#E8963B',
    },
    notesFeedStack: {
      gap: 16,
    },
    subSectionBlock: {
      gap: 9,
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
      fontSize: 14.5,
      fontWeight: '700',
      color: palette.ink,
    },
    subSectionMeta: {
      fontSize: 11.5,
      color: palette.muted,
    },
    notesEmptyGlassCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: palette.preset !== 'classic' ? palette.surfaceElevated : isDark ? 'rgba(28, 34, 31, 0.86)' : 'rgba(255, 253, 249, 0.90)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : tint(palette.pine, 0.10),
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 14,
      ...glassShadow,
    },
    notesEmptyIconMedallion: {
      width: 34,
      height: 34,
      borderRadius: 11,
      backgroundColor: isDark ? tint(palette.pine, 0.14) : tint(palette.pine, 0.08),
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    compactEmptyText: {
      flex: 1,
      fontSize: 12.5,
      color: palette.muted,
      lineHeight: 19,
    },
    cardsStack: {
      gap: 12,
    },
    noteGlassCard: {
      backgroundColor: palette.preset !== 'classic' ? palette.surfaceElevated : isDark ? 'rgba(28, 34, 31, 0.92)' : 'rgba(255, 253, 249, 0.94)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : tint(palette.pine, 0.11),
      borderRadius: 20,
      paddingHorizontal: 15,
      paddingVertical: 14,
      gap: 11,
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: isDark
              ? 'linear-gradient(180deg, rgba(31, 38, 35, 0.92) 0%, rgba(23, 29, 26, 0.96) 100%)'
              : 'linear-gradient(180deg, rgba(255, 253, 249, 0.95) 0%, rgba(249, 246, 238, 0.98) 100%)',
            backdropFilter: 'blur(20px) saturate(150%)',
            WebkitBackdropFilter: 'blur(20px) saturate(150%)',
            boxShadow: isDark
              ? '0 12px 28px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.09)'
              : '0 8px 22px rgba(24, 36, 28, 0.055), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
          } as unknown as ViewStyle)
        : glassShadow),
    },
    noteHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    noteMetaLead: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minWidth: 0,
    },
    noteColorDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      flexShrink: 0,
    },
    noteBookMeta: {
      flex: 1,
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    noteTime: {
      fontSize: 11,
      color: palette.subtle,
      flexShrink: 0,
      fontVariant: ['tabular-nums'],
    },
    noteQuoteStrip: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 10,
      borderRadius: 13,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    noteQuoteBar: {
      width: 3,
      borderRadius: 2,
      flexShrink: 0,
    },
    passageQuoteText: {
      flex: 1,
      fontFamily: DAWN_SERIF,
      fontSize: 12.5,
      color: isDark ? 'rgba(235, 241, 237, 0.82)' : 'rgba(29, 37, 32, 0.78)',
      lineHeight: 20,
    },
    noteBodyText: {
      fontSize: 14.5,
      fontWeight: '500',
      color: palette.ink,
      lineHeight: 22.5,
      paddingHorizontal: 2,
    },
    noteActionsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.07)',
    },
    noteJumpBtn: {
      minHeight: 32,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? tint(palette.pine, 0.13) : tint(palette.pine, 0.08),
    },
    noteJumpBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    noteEditBtn: {
      minHeight: 32,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 11,
      paddingVertical: 5,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(27, 38, 33, 0.045)',
    },
    noteEditText: {
      fontSize: 12,
      color: palette.muted,
      fontWeight: '600',
    },
    favSourceChip: {
      flexShrink: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? tint(palette.pine, 0.13) : tint(palette.pine, 0.08),
    },
    favSourceChipWarm: {
      backgroundColor: isDark ? 'rgba(232, 150, 59, 0.16)' : 'rgba(232, 150, 59, 0.12)',
    },
    favSourceChipText: {
      flexShrink: 1,
      fontSize: 11.5,
      fontWeight: '700',
      color: palette.pine,
    },
    favSourceChipTextWarm: {
      color: isDark ? '#F4C078' : '#B44F22',
    },
    bookmarkGlassCard: {
      backgroundColor: palette.preset !== 'classic' ? palette.surfaceElevated : isDark ? 'rgba(28, 34, 31, 0.92)' : 'rgba(255, 253, 249, 0.94)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : tint(palette.pine, 0.11),
      borderRadius: 20,
      overflow: 'hidden',
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: isDark
              ? 'linear-gradient(180deg, rgba(31, 38, 35, 0.92) 0%, rgba(23, 29, 26, 0.96) 100%)'
              : 'linear-gradient(180deg, rgba(255, 253, 249, 0.95) 0%, rgba(249, 246, 238, 0.98) 100%)',
            backdropFilter: 'blur(20px) saturate(150%)',
            WebkitBackdropFilter: 'blur(20px) saturate(150%)',
            boxShadow: isDark
              ? '0 12px 28px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.09)'
              : '0 8px 22px rgba(24, 36, 28, 0.055), inset 0 1px 0 rgba(255, 255, 255, 0.94)',
          } as unknown as ViewStyle)
        : glassShadow),
    },
    bookmarkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 58,
      paddingHorizontal: 14,
      paddingVertical: 11,
      gap: 10,
    },
    listRowBorder: {
      borderTopWidth: 1,
      borderTopColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(27, 38, 33, 0.07)',
    },
    bookmarkRowMain: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      minWidth: 0,
    },
    bookmarkMedallion: {
      width: 34,
      height: 34,
      borderRadius: 11,
      backgroundColor: isDark ? 'rgba(232, 150, 59, 0.16)' : 'rgba(232, 150, 59, 0.12)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(232, 150, 59, 0.24)' : 'rgba(232, 150, 59, 0.18)',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    listRowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2.5,
    },
    listRowTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    listRowSub: {
      fontSize: 11.5,
      color: palette.muted,
    },
    inlineRemoveBtn: {
      minHeight: 30,
      justifyContent: 'center',
      paddingHorizontal: 11,
      paddingVertical: 4,
      borderRadius: radius.pill,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(27, 38, 33, 0.05)',
      flexShrink: 0,
    },
    inlineRemoveText: {
      fontSize: 11.5,
      color: palette.muted,
      fontWeight: '600',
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
      minHeight: 44,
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
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 40,
      gap: 6,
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
    encodingHeader: {
      flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'space-between',
    },
    encodingText: { color: palette.ink, fontSize: 14, lineHeight: 21 },
    encodingButton: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 4 },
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
    importSuccessWrap: {
      alignItems: 'center',
      paddingVertical: 14,
      gap: 10,
    },
    importSuccessRow: {
      flexDirection: 'row',
      gap: 16,
      paddingVertical: 6,
      maxWidth: 480,
      width: '100%',
      alignSelf: 'center',
    },
    importSummaryCopy: {
      minWidth: 0,
      alignItems: 'center',
      gap: 8,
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
    followedComicSection: {
      gap: 10,
    },
    followedComicHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    followedComicTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    followedComicDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: palette.pine,
    },
    followedComicTitle: {
      fontFamily: DAWN_SERIF,
      fontSize: 16,
      fontWeight: '700',
      color: palette.ink,
    },
    followedComicCountPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    followedComicCountText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: palette.pine,
    },
    followedComicMoreBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: palette.pineSoft,
    },
    followedComicMoreText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    followedComicRow: {
      gap: 10,
      paddingRight: 6,
    },
    followedComicCard: {
      width: 244,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: palette.surfaceTranslucent,
      padding: 10,
      ...(Platform.OS === 'web'
        ? ({
            boxShadow: isDark
              ? `0 8px 20px rgba(0, 0, 0, 0.34), inset 0 1px 0 ${palette.specularRim}`
              : `0 6px 16px rgba(24, 38, 32, 0.06), inset 0 1px 0 ${palette.specularRim}`,
          } as unknown as ViewStyle)
        : {}),
    },
    followedComicCardFull: {
      width: '100%',
      padding: 12,
    },
    followedComicCardWide: {
      width: 288,
    },
    followedComicCardMain: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
    },
    followedComicCoverHit: {
      flexShrink: 0,
    },
    followedComicTextHit: {
      gap: 3,
    },
    followedComicCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    followedComicBookTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    followedComicSource: {
      fontSize: 11.5,
      color: palette.pine,
      fontWeight: '600',
    },
    followedComicProgress: {
      fontSize: 11.5,
      color: palette.muted,
    },
    followedComicFooterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 4,
    },
    followedComicActionPill: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.pine,
    },
    followedComicActionText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: isDark ? '#081611' : '#FFFFFF',
    },
    followedComicRemoveBtn: {
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    followedComicRemoveText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: palette.muted,
    },
    followedMediaDot: {
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: '#FF6B3D',
    },
    followedMediaCountPill: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255, 107, 61, 0.20)' : 'rgba(255, 107, 61, 0.12)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(255, 134, 96, 0.44)' : 'rgba(255, 107, 61, 0.28)',
    },
    followedMediaCountText: {
      fontSize: 11.5,
      fontWeight: '700',
      color: isDark ? '#FFB299' : '#C9471E',
    },
    followedMediaMoreBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: isDark ? 'rgba(255, 107, 61, 0.18)' : 'rgba(255, 107, 61, 0.10)',
    },
    followedMediaMoreText: {
      fontSize: 12,
      fontWeight: '600',
      color: isDark ? '#FFB299' : '#C9471E',
    },
    followedMediaFilterRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexWrap: 'wrap',
    },
    followedMediaFilterPill: {
      paddingHorizontal: 10,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    followedMediaFilterPillActive: {
      backgroundColor: isDark ? 'rgba(255, 107, 61, 0.22)' : 'rgba(255, 107, 61, 0.12)',
      borderColor: isDark ? 'rgba(255, 134, 96, 0.48)' : 'rgba(255, 107, 61, 0.34)',
    },
    followedMediaFilterText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: palette.muted,
    },
    followedMediaFilterTextActive: {
      color: isDark ? '#FFB299' : '#C9471E',
      fontWeight: '700',
    },
    followedMediaTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minWidth: 0,
    },
    followedMediaKindPill: {
      paddingHorizontal: 5,
      paddingVertical: 1.5,
      borderRadius: 5,
      flexShrink: 0,
    },
    followedMediaKindDrama: {
      backgroundColor: isDark ? 'rgba(255, 107, 61, 0.22)' : 'rgba(255, 107, 61, 0.13)',
    },
    followedMediaKindVideo: {
      backgroundColor: palette.pineSoft,
    },
    followedMediaKindText: {
      fontSize: 10,
      fontWeight: '700',
    },
    followedMediaKindTextDrama: {
      color: isDark ? '#FFB299' : '#C9471E',
    },
    followedMediaKindTextVideo: {
      color: palette.pine,
    },
    followedMediaSourceDrama: {
      color: isDark ? '#FFB299' : '#C9471E',
    },
    followedMediaActionDrama: {
      backgroundColor: '#FF6B3D',
    },
  });
}
