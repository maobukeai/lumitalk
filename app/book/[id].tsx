import { useReadingFollow } from '../../src/components/useReadingFollow';
import { chapterStart } from '../../src/domain/readingAnchor';
import { useReaderAnchor } from '../../src/components/reader/useReaderAnchor';
import { useSoftKeyboardVisible } from '../../src/components/useSoftKeyboardVisible';
import { pickReadingExercise } from '../../src/content/spokenExercises';
import { normalizeHeadingForCompare, sectionReadingContent } from '../../src/domain/readingText';
import {
  BookSearch,
  type BookSearchHitRef,
  type BookSearchScope,
} from '../../src/components/BookSearch';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Animated,
  BackHandler,
  Easing,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type TextStyle,
} from 'react-native';
import {
  FrostedBlurTarget,
  FrostedBlurTargetContext,
  FrostedGlassBackdrop,
} from '../../src/components/FrostedGlassBackdrop';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, {
  Circle as SvgCircle,
  Defs,
  Line as SvgLine,
  LinearGradient as SvgLinearGradient,
  Path as SvgPath,
  RadialGradient as SvgRadialGradient,
  Rect as SvgRect,
  Stop as SvgStop,
} from 'react-native-svg';
import { RecitationSheet } from '../../src/components/RecitationSheet';
import { narrationLabel, narrationRecovery, type OnlineNarrationSession } from '../../src/components/reader/narrationSession';
import { GeminiSetupSheet } from '../../src/components/GeminiSetupSheet';
import { OpenAISetupSheet } from '../../src/components/OpenAISetupSheet';
import { getAppRuntime } from '../../src/bootstrap';
import { createGoogleReader } from '../../src/platform/googleReader';
import { createLiveBookReader } from '../../src/platform/liveBookReader';
import {
  createOpenAILiveBookReader,
  createOpenAIStreamBookReader,
} from '../../src/platform/openAIReader';
import { primeNarrationAudio } from '../../src/platform/clipPlayer';
import {
  buildChapterNarrationBatches,
  CHAPTER_NARRATION_MAX_CHARS,
  NARRATION_PRIVATE,
  requestNarration,
  resolveChapterBatchParagraphIndex,
  streamNarration,
  type ChapterNarrationBatch,
} from '../../src/infrastructure/voice/googleNarration';
import { isGoogleVoiceEndpoint, liveDestination, openAIRealtimeEndpointIssue } from '../../src/domain/serviceAddress';
import {
  OPENAI_REALTIME_PROVIDER_ID,
  OPENAI_REALTIME_TRANSPORT,
  type BookNarrationEngine,
  type BookNarrationScope,
} from '../../src/domain/types';
import { DEFAULT_FEATURED_LIVE_VOICE } from '../../src/content/voicePalette';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import {
  AudiobookBar,
  BackIcon,
  BookCover,
  BookIcon,
  BookmarkIcon,
  CheckIcon,
  ChevronIcon,
  LockIcon,
  MOBILE_WEB_FRAME_BREAKPOINT,
  MicIcon,
  ReaderAskAiSheet,
  PrimaryButton,
  SheetModal,
  ShieldIcon,
  SearchIcon,
  SoundWaveIcon,
  SparkIcon,
  useReduceMotion,
  useResponsiveLayout,
  type AudiobookPlaybackState,
  type AudiobookRate,
  type AudiobookSleepOption,
  type CrossBookViewpointItem,
  type ReaderAskAction,
} from '../../src/components';
import type { KnowledgeItem } from '../../src/domain/types';
import { ReadingNoteEditor } from '../../src/components/ReadingNoteEditor';
import {
  WeReadFoliateReader,
  isDomWebViewAvailable,
  type WeReadFlatSection,
} from '../../src/components/reader/WeReadFoliateReader';
import { buildWebnovelTocEntries } from '../../src/domain/webnovelDirectory';
import { ComicReader } from '../../src/components/reader/ComicReader';
import {
  buildTintedFrostedTokens,
  getFrostedSurfaceStyle,
} from '../../src/components/reader/frostedGlass';
import { isComicBook } from '../../src/components/reader/comicManifest';
import {
  loadReaderVisualPrefs,
  resolveReaderImmersiveStatusBar,
} from '../../src/components/reader/readerVisualPrefs';
import {
  resetReaderStatusBarState,
  setReaderStatusBarState,
} from '../../src/components/reader/readerStatusBarController';
import {
  BOOK_RATES,
  createBookReaderTtsController,
  type BookReaderTtsController,
  type BookReaderTtsRate,
} from '../../src/platform/bookReaderTts';
import {
  useAppStore,
  type EnhancedBookChapterSummary,
  type ReaderFontFamilyPreset,
  type ReaderLineHeightPreset,
  type ReadingNoteItem,
} from '../../src/state/useAppStore';
import { radius, resolveTouchHitSlop, typography } from '../../src/theme/tokens';

interface FlatBookSection {
  card: KnowledgeItem;
  chapter: EnhancedBookChapterSummary;
  globalIndex: number;
  indexInChapter: number;
}

interface AskAiPassageSource {
  cardId: string;
  bookId: string;
  bookTitle: string;
  chapterId: string | null;
  chapterIndex: number;
  chapterTitle: string;
  localOnly: boolean;
}


interface ReaderPalette {
  readonly canvasBg: string;
  readonly surfaceBg: string;
  readonly surfaceElevated: string;
  readonly surfaceSoft: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly accentSolid: string;
  readonly accentSoft: string;
  readonly accentBorder: string;
  readonly accentTextOnSolid: string;
  readonly warm: string;
  readonly warmSolid: string;
  readonly warmSoft: string;
  readonly warmBorder: string;
  readonly border: string;
  readonly divider: string;
  readonly activeParaBg: string;
  readonly activeParaBorder: string;
  readonly speakingParaBg: string;
  readonly speakingParaBorder: string;
  readonly pitfallBg: string;
  readonly pitfallBorder: string;
  readonly pitfallTitle: string;
  readonly pitfallText: string;
  readonly goodBg: string;
  readonly goodBorder: string;
  readonly goodTitle: string;
  readonly goodText: string;
  readonly backdrop: string;
}

type ReaderPaperTheme = 'day' | 'sepia' | 'night';

const DAY_PALETTE: ReaderPalette = {
  canvasBg: '#FAF8F4',
  surfaceBg: 'rgba(255, 255, 255, 0.90)',
  surfaceElevated: '#FFFFFF',
  surfaceSoft: '#F3EFE8',
  textPrimary: '#1B2421',
  textSecondary: '#5A6762',
  textMuted: '#5F7069',
  accent: '#184237',
  accentSolid: '#184237',
  accentSoft: '#E9F2EE',
  accentBorder: 'rgba(24, 66, 55, 0.18)',
  accentTextOnSolid: '#FFFFFF',
  warm: '#E4692D',
  warmSolid: '#E4692D',
  warmSoft: '#FFF1E7',
  warmBorder: 'rgba(228, 105, 45, 0.30)',
  border: 'rgba(24, 66, 55, 0.09)',
  divider: 'rgba(24, 66, 55, 0.07)',
  activeParaBg: 'rgba(240, 123, 64, 0.11)',
  activeParaBorder: '#E4692D',
  speakingParaBg: 'rgba(24, 66, 55, 0.08)',
  speakingParaBorder: '#184237',
  pitfallBg: '#FDF3F0',
  pitfallBorder: '#F2CFC6',
  pitfallTitle: '#A93822',
  pitfallText: '#4F3029',
  goodBg: '#F0F8F3',
  goodBorder: '#C4E2D0',
  goodTitle: '#184237',
  goodText: '#244136',
  backdrop: 'rgba(16, 23, 20, 0.38)',
};

const SEPIA_PALETTE: ReaderPalette = {
  canvasBg: '#F4ECDC',
  surfaceBg: 'rgba(252, 246, 234, 0.92)',
  surfaceElevated: '#FBF6EA',
  surfaceSoft: '#EAE0CC',
  textPrimary: '#2C2318',
  textSecondary: '#695B48',
  textMuted: '#74624E',
  accent: '#245747',
  accentSolid: '#245747',
  accentSoft: '#E5ECE2',
  accentBorder: 'rgba(36, 87, 71, 0.22)',
  accentTextOnSolid: '#FFFFFF',
  warm: '#D46026',
  warmSolid: '#D46026',
  warmSoft: '#FBEAD9',
  warmBorder: 'rgba(212, 96, 38, 0.30)',
  border: 'rgba(92, 68, 38, 0.13)',
  divider: 'rgba(92, 68, 38, 0.10)',
  activeParaBg: 'rgba(212, 96, 38, 0.13)',
  activeParaBorder: '#D46026',
  speakingParaBg: 'rgba(36, 87, 71, 0.10)',
  speakingParaBorder: '#245747',
  pitfallBg: '#F9EAE2',
  pitfallBorder: '#E7C5B5',
  pitfallTitle: '#9E3822',
  pitfallText: '#4A2C22',
  goodBg: '#E9EFE5',
  goodBorder: '#C2D5C2',
  goodTitle: '#245747',
  goodText: '#283F35',
  backdrop: 'rgba(32, 24, 14, 0.44)',
};

const NIGHT_PALETTE: ReaderPalette = {
  canvasBg: '#0D1016',
  surfaceBg: 'rgba(20, 25, 34, 0.90)',
  surfaceElevated: '#171C26',
  surfaceSoft: '#1D2432',
  textPrimary: '#F0F4F8',
  textSecondary: '#A6B2C0',
  textMuted: '#8D9AA8',
  accent: '#4CE0A8',
  accentSolid: '#2CB683',
  accentSoft: 'rgba(76, 224, 168, 0.14)',
  accentBorder: 'rgba(76, 224, 168, 0.30)',
  accentTextOnSolid: '#0A0B0E',
  warm: '#FF8A4C',
  warmSolid: '#E36B2C',
  warmSoft: 'rgba(255, 138, 76, 0.16)',
  warmBorder: 'rgba(255, 138, 76, 0.36)',
  border: 'rgba(255, 255, 255, 0.11)',
  divider: 'rgba(255, 255, 255, 0.08)',
  activeParaBg: 'rgba(255, 138, 76, 0.15)',
  activeParaBorder: '#FF8A4C',
  speakingParaBg: 'rgba(76, 224, 168, 0.14)',
  speakingParaBorder: '#4CE0A8',
  pitfallBg: 'rgba(255, 110, 92, 0.14)',
  pitfallBorder: 'rgba(255, 110, 92, 0.34)',
  pitfallTitle: '#FF9E91',
  pitfallText: '#F0D5D0',
  goodBg: 'rgba(76, 224, 168, 0.14)',
  goodBorder: 'rgba(76, 224, 168, 0.30)',
  goodTitle: '#4CE0A8',
  goodText: '#DCECE4',
  backdrop: 'rgba(6, 8, 12, 0.72)',
};

const RATE_CYCLE: readonly AudiobookRate[] = BOOK_RATES;

function resolveNearestBookReaderTtsRate(
  rate?: number | null
): BookReaderTtsRate {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return 1;
  }
  let closest: BookReaderTtsRate = RATE_CYCLE[0] ?? 1;
  let minDiff = Math.abs(rate - closest);
  for (let i = 1; i < RATE_CYCLE.length; i += 1) {
    const candidate = RATE_CYCLE[i]!;
    const diff = Math.abs(rate - candidate);
    if (diff < minDiff) {
      minDiff = diff;
      closest = candidate;
    }
  }
  return closest;
}
const SLEEP_CYCLE: readonly AudiobookSleepOption[] = [null, 15, 30, 'chapter_end'];

const LINE_HEIGHT_OPTIONS: readonly {
  readonly key: ReaderLineHeightPreset;
  readonly label: string;
  readonly ratio: number;
}[] = [
  { key: 'compact', label: '紧凑', ratio: 1.62 },
  { key: 'standard', label: '标准', ratio: 1.84 },
  { key: 'relaxed', label: '舒朗', ratio: 2.06 },
];

const FONT_FAMILY_OPTIONS: readonly {
  readonly key: ReaderFontFamilyPreset;
  readonly label: string;
}[] = [
  { key: 'serif', label: '宋体' },
  { key: 'sans', label: '无衬线' },
];

const DAWN_SERIF_FONT_STACK =
  '"Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif';

function resolveLineHeightRatio(preset: ReaderLineHeightPreset): number {
  const matched = LINE_HEIGHT_OPTIONS.find((item) => item.key === preset);
  return matched ? matched.ratio : 1.84;
}

function resolveReaderBodyFontFamily(
  preset: ReaderFontFamilyPreset
): string | undefined {
  if (preset === 'serif') {
    if (Platform.OS === 'web') {
      return DAWN_SERIF_FONT_STACK;
    }
    return Platform.OS === 'ios' ? 'Songti SC' : 'serif';
  }
  if (Platform.OS === 'web') {
    return typography.fontFamily.sans;
  }
  return undefined;
}

function DawnReaderAmbientBg({
  theme,
}: {
  theme: ReaderPaperTheme;
}): React.JSX.Element {
  const warmOpacity = theme === 'night' ? 0.12 : 0.15;
  const pineColor = theme === 'night' ? '#48A88A' : theme === 'sepia' ? '#5C4A30' : '#184237';
  const pineOpacity = theme === 'night' ? 0.11 : 0.06;
  const warmColor = theme === 'sepia' ? '#D98648' : '#F4A678';

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%" viewBox="0 0 360 740" preserveAspectRatio="none">
        <Defs>
          <SvgRadialGradient id="readerDawnWarm" cx="88%" cy="6%" r="54%">
            <SvgStop offset="0%" stopColor={warmColor} stopOpacity={warmOpacity} />
            <SvgStop offset="100%" stopColor={warmColor} stopOpacity={0} />
          </SvgRadialGradient>
          <SvgRadialGradient id="readerDawnPine" cx="12%" cy="10%" r="48%">
            <SvgStop offset="0%" stopColor={pineColor} stopOpacity={pineOpacity} />
            <SvgStop offset="100%" stopColor={pineColor} stopOpacity={0} />
          </SvgRadialGradient>
        </Defs>
        <SvgRect x="0" y="0" width="360" height="740" fill="url(#readerDawnWarm)" />
        <SvgRect x="0" y="0" width="360" height="740" fill="url(#readerDawnPine)" />
      </Svg>
    </View>
  );
}

function TocLinesIcon({
  size = 14,
  color,
}: {
  size?: number;
  color: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <SvgLine x1="4" y1="6" x2="20" y2="6" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <SvgLine x1="4" y1="12" x2="15" y2="12" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
      <SvgLine x1="4" y1="18" x2="18" y2="18" stroke={color} strokeWidth={1.9} strokeLinecap="round" />
    </Svg>
  );
}

function HeadphonesIcon({
  size = 14,
  color,
}: {
  size?: number;
  color: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <SvgPath
        d="M3 18v-6a9 9 0 0 1 18 0v6"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <SvgPath
        d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function MiniDawnOrbButton({
  onPress,
  reduceMotion,
  selection,
}: {
  onPress: () => void;
  selection?: boolean;
  reduceMotion: boolean;
}): React.JSX.Element {
  const breatheAnim = useRef(new Animated.Value(0)).current;

  // Let the reading surface settle after introducing the action.
  useFocusEffect(useCallback(() => {
    breatheAnim.setValue(0);
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breatheAnim, {
          toValue: 1,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(breatheAnim, {
          toValue: 0,
          duration: 1600,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
      { iterations: 2 },
    );
    loop.start();
    return () => loop.stop();
  }, [breatheAnim, reduceMotion, selection]));

  const orbScale = breatheAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.045],
  });
  const haloScale = breatheAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 1.13],
  });
  const haloOpacity = breatheAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.48, 0.14],
  });

  const webOrbGradientStyle =
    Platform.OS === 'web'
      ? ({
          backgroundImage:
            'radial-gradient(circle at 30% 26%, #FFE2C7 0%, #F8A16E 44%, #E3682C 92%)',
          boxShadow:
            '0 10px 22px rgba(228, 105, 45, 0.36), inset 0 1px 4px rgba(255, 255, 255, 0.72)',
        } as Record<string, unknown>)
      : null;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={selection ? '用搜索选段开口练' : '用本节开口练'}
      style={({ pressed }) => [
        styles.miniOrbTouch,
        pressed && { opacity: 0.9 },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.miniOrbHalo,
          {
            opacity: haloOpacity,
            transform: [{ scale: haloScale }],
          },
        ]}
      />
      <Animated.View
        style={[
          styles.miniOrbCore,
          webOrbGradientStyle,
          { transform: [{ scale: orbScale }] },
        ]}
      >
        {Platform.OS !== 'web' ? (
          <View style={styles.miniOrbSvgBg} pointerEvents="none">
            <Svg width={48} height={48} viewBox="0 0 48 48">
              <Defs>
                <SvgRadialGradient id="miniDawnOrbGrad" cx="32%" cy="26%" r="72%">
                  <SvgStop offset="0%" stopColor="#FFE2C7" />
                  <SvgStop offset="45%" stopColor="#F8A16E" />
                  <SvgStop offset="100%" stopColor="#E3682C" />
                </SvgRadialGradient>
              </Defs>
              <SvgCircle cx="24" cy="24" r="24" fill="url(#miniDawnOrbGrad)" />
            </Svg>
          </View>
        ) : null}
        <View style={styles.miniOrbIconLayer} pointerEvents="none">
          <MicIcon size={19} color="#FFFFFF" />
        </View>
      </Animated.View>
    </Pressable>
  );
}

const WEB_NOWRAP_STYLE: TextStyle | undefined =
  Platform.OS === 'web'
    ? ({ whiteSpace: 'nowrap' } as unknown as TextStyle)
    : undefined;

function getBookMasteryLabel(item: KnowledgeItem, today: string): string {
  if (item.nextReviewAt) {
    if (item.nextReviewAt <= today) return '今天复习';
    const date = item.nextReviewAt.slice(5).replace('-', '/');
    return date + ' 复习';
  }
  return item.mastery === 'mastered' ? '已掌握' : '巩固中';
}

function hasSameReadingSource(current: KnowledgeItem, selected: KnowledgeItem): boolean {
  return current.bookId === selected.bookId && current.chapterId === selected.chapterId &&
    current.rawSourceText === selected.rawSourceText && current.title === selected.title &&
    current.summary === selected.summary && current.coreMechanism === selected.coreMechanism &&
    current.lifeCase === selected.lifeCase && current.exampleDialogue === selected.exampleDialogue &&
    current.mantra === selected.mantra && current.commonPitfall === selected.commonPitfall;
}

interface ReaderProgressWireHandle {
  setRatio: (ratio: number) => void;
}

/** 独立 2px 朝霞进度丝叶组件：滚动时仅自身刷新，不触发 7000 行 BookDetailScreen 重渲染 */
const ReaderProgressWire = React.memo(
  React.forwardRef<
    ReaderProgressWireHandle,
    {
      activeGlobalIndex: number;
      totalSections: number;
      dividerColor: string;
      accentColor: string;
      warmColor: string;
    }
  >(function ReaderProgressWire(
    { activeGlobalIndex, totalSections, dividerColor, accentColor, warmColor },
    ref
  ) {
    const [ratio, setRatio] = useState(0);
    React.useImperativeHandle(ref, () => ({
      setRatio(next: number) {
        const clamped = Math.max(0, Math.min(1, next));
        setRatio((prev) => (Math.abs(prev - clamped) < 0.004 ? prev : clamped));
      },
    }), []);
    const pct = Math.max(
      0,
      Math.min(100, ((activeGlobalIndex + ratio) / Math.max(1, totalSections)) * 100)
    );
    return (
      <View style={[styles.progressWireTrack, { backgroundColor: dividerColor }]}>
        <View style={[styles.progressWireFillWrap, { width: `${pct}%` }]}>
          <Svg width="100%" height={2} viewBox="0 0 100 2" preserveAspectRatio="none">
            <Defs>
              <SvgLinearGradient id="dawnWireGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <SvgStop offset="0%" stopColor={accentColor} />
                <SvgStop offset="100%" stopColor={warmColor} />
              </SvgLinearGradient>
            </Defs>
            <SvgRect x="0" y="0" width="100" height="2" fill="url(#dawnWireGrad)" />
          </Svg>
        </View>
      </View>
    );
  })
);

function formatChapterHeading(chapter: EnhancedBookChapterSummary): string {
  const title = chapter.chapterTitle.trim();
  if (!title) return `第 ${chapter.chapterIndex} 章`;
  if (/^第\s*[0-9一二三四五六七八九十百千万]+\s*[章回节部篇]/.test(title)) {
    return title;
  }
  return `第 ${chapter.chapterIndex} 章 · ${title}`;
}

export default function BookDetailScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{
    id?: string | string[];
    cardId?: string | string[];
    chapterIndex?: string | string[];
    openToc?: string | string[];
  }>();
  const rawBookId = Array.isArray(params.id) ? params.id[0] : params.id;
  const rawCardId = Array.isArray(params.cardId)
    ? params.cardId[0]
    : params.cardId;
  const rawChapterIndex = Array.isArray(params.chapterIndex)
    ? params.chapterIndex[0]
    : params.chapterIndex;
  const rawOpenToc = Array.isArray(params.openToc)
    ? params.openToc[0]
    : params.openToc;

  const { isWide, isCompact, width, height } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const showSideBySideContrast = width >= 640;

  const { width: rawWindowWidth, height: rawWindowHeight } = useWindowDimensions();

  // ---- Store State ----
  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const bookShelf = useAppStore((s) => s.bookShelf);
  const savedBookProgress = useAppStore((s) =>
    rawBookId ? s.readingProgressByBook[rawBookId] : undefined
  );
  const readerFontSize = useAppStore((s) => s.readerFontSize);
  const readerLineHeight = useAppStore((s) => s.readerLineHeight);
  const readerFontFamily = useAppStore((s) => s.readerFontFamily);
  const readerNightMode = useAppStore((s) => s.readerNightMode);
  const readingNotes = useAppStore((s) => s.readingNotes);
  const preferredTtsRate = useAppStore((s) => s.voicePreferences.ttsRate);

  // ---- Store Actions ----
  const markCardStudied = useAppStore((s) => s.markCardStudied);
  const saveBookReadingPosition = useAppStore((s) => s.saveBookReadingPosition);
  const toggleBookCardBookmark = useAppStore((s) => s.toggleBookCardBookmark);
  const markBookCardRead = useAppStore((s) => s.markBookCardRead);
  const setReaderFontSize = useAppStore((s) => s.setReaderFontSize);
  const setReaderLineHeight = useAppStore((s) => s.setReaderLineHeight);
  const setReaderFontFamily = useAppStore((s) => s.setReaderFontFamily);
  const toggleReaderNightMode = useAppStore((s) => s.toggleReaderNightMode);
  const addReadingNote = useAppStore((s) => s.addReadingNote);
  const editReadingNote = useAppStore((s) => s.editReadingNote);
  const deleteReadingNote = useAppStore((s) => s.deleteReadingNote);
  const [editingNote, setEditingNote] = useState<ReadingNoteItem | null>(null);
  const askAboutBookPassage = useAppStore((s) => s.askAboutBookPassage);
  const distillSingleChapter = useAppStore((s) => s.distillSingleChapter);
  const setKnowledgeLocalOnly = useAppStore((s) => s.setKnowledgeLocalOnly);
  const setBookLocalOnly = useAppStore((s) => s.setBookLocalOnly);
  const saveKnowledgeNote = useAppStore((s) => s.saveKnowledgeNote);
  const markKnowledgeUnderstood = useAppStore((s) => s.markKnowledgeUnderstood);
  const setVoiceMode = useAppStore((s) => s.setVoiceMode);
  const selectDialogueBookTarget = useAppStore(
    (s) => s.selectDialogueBookTarget
  );
  const selectKnowledge = useAppStore((s) => s.selectKnowledge);
  const getWebnovelContinuationForBook = useAppStore(
    (s) => s.getWebnovelContinuationForBook
  );
  const loadMoreWebnovelChapters = useAppStore(
    (s) => s.loadMoreWebnovelChapters
  );
  const prefetchWebnovelChapter = useAppStore(
    (s) => s.prefetchWebnovelChapter
  );
  const showToast = useAppStore((s) => s.showToast);
  const todayDate = useAppStore((s) => s.todayDate);

  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  const safeInsets = useSafeAreaInsets();
  const [sepiaMode, setSepiaMode] = useState(false);
  const paperTheme: ReaderPaperTheme = readerNightMode ? 'night' : sepiaMode ? 'sepia' : 'day';
  const palette =
    paperTheme === 'night'
      ? NIGHT_PALETTE
      : paperTheme === 'sepia'
        ? SEPIA_PALETTE
        : DAY_PALETTE;

  // Web 端注入宋体回退 CSS + 隐藏阅读区桌面滚动条
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const styleId = 'lumitalk-dawn-serif-css';
    if (!document.getElementById(styleId)) {
      const styleEl = document.createElement('style');
      styleEl.id = styleId;
      styleEl.textContent = `[data-dawn-serif="1"] { font-family: ${DAWN_SERIF_FONT_STACK} !important; }`;
      document.head.appendChild(styleEl);
    }
    const scrollCssId = 'lumitalk-reader-scroll-css';
    if (!document.getElementById(scrollCssId)) {
      const scrollEl = document.createElement('style');
      scrollEl.id = scrollCssId;
      scrollEl.textContent =
        '[data-reader-scroll="1"] { scrollbar-width: none !important; } [data-reader-scroll="1"]::-webkit-scrollbar { display: none !important; }';
      document.head.appendChild(scrollEl);
    }
    const selectionCssId = 'lumitalk-reader-selection-css';
    if (!document.getElementById(selectionCssId)) {
      const selEl = document.createElement('style');
      selEl.id = selectionCssId;
      selEl.textContent = `
[data-reader-theme="day"] ::selection {
  background-color: rgba(240, 152, 78, 0.24) !important;
  color: #1B2420 !important;
}
[data-reader-theme="day"] ::-moz-selection {
  background-color: rgba(240, 152, 78, 0.24) !important;
  color: #1B2420 !important;
}
[data-reader-theme="sepia"] ::selection {
  background-color: rgba(214, 128, 62, 0.26) !important;
  color: #2B2118 !important;
}
[data-reader-theme="sepia"] ::-moz-selection {
  background-color: rgba(214, 128, 62, 0.26) !important;
  color: #2B2118 !important;
}
[data-reader-theme="night"] ::selection {
  background-color: rgba(242, 156, 86, 0.30) !important;
  color: #F6F0E4 !important;
}
[data-reader-theme="night"] ::-moz-selection {
  background-color: rgba(242, 156, 86, 0.30) !important;
  color: #F6F0E4 !important;
}
@keyframes lumitalkReaderBubblePop {
  from { opacity: 0; transform: translateY(4px) scale(0.97); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
[data-reader-bubble="1"] {
  animation: lumitalkReaderBubblePop 0.16s cubic-bezier(0.22, 1, 0.36, 1) both;
}
`;
      document.head.appendChild(selEl);
    }
  }, []);

  const book = useMemo(() => bookShelf.find(item => item.id === rawBookId) ?? null, [bookShelf, rawBookId]);
  const webnovelDirectory = useAppStore(
    (s) => (book ? s.webnovelDirectoriesByBookId[book.id] : undefined) ?? null
  );
  const loadWebnovelDirectoryForBook = useAppStore((s) => s.loadWebnovelDirectoryForBook);

  const [loadingMoreWebnovel, setLoadingMoreWebnovel] = useState(false);
  const [webnovelContinuationError, setWebnovelContinuationError] = useState<string | null>(null);
  const [openingWebnovelChapterIndex, setOpeningWebnovelChapterIndex] = useState<number | null>(null);

  const webnovelContinuationInfo = useMemo(() => {
    if (!book) return null;
    return getWebnovelContinuationForBook(book.id);
  }, [book, getWebnovelContinuationForBook]);

  // 旧版本导入的网文还没有完整目录：打开书页时后台补抓一次（只翻目录页，不抓正文）
  useEffect(() => {
    if (!book || webnovelDirectory || !webnovelContinuationInfo) return;
    void loadWebnovelDirectoryForBook(book.id);
  }, [book, webnovelDirectory, webnovelContinuationInfo, loadWebnovelDirectoryForBook]);

  const selectedCardIdRef = useRef<string | null>(null);

  const handleLoadMoreWebnovelChapters = useCallback(async () => {
    if (!book || loadingMoreWebnovel) return;
    setLoadingMoreWebnovel(true);
    setWebnovelContinuationError(null);
    try {
      const currentBook = useAppStore.getState().getBookById(book.id) ?? book;
      const activeId = selectedCardIdRef.current;
      const currentChapterIdx =
        currentBook.chapters.find((ch) =>
          ch.cards.some((c) => c.id === activeId)
        )?.chapterIndex ??
        currentBook.chapters[currentBook.chapters.length - 1]?.chapterIndex ??
        0;
      const res = await loadMoreWebnovelChapters(book.id, {
        afterChapterIndex: currentChapterIdx,
      });
      if (!res.ok) {
        const msg = res.message || '加载下一章失败，请稍后重试。';
        setWebnovelContinuationError(msg);
        showToast(msg, 'error');
        return;
      }
      if (res.addedChapters > 0) {
        if (res.firstAddedCardId) {
          setSelectedCardId(res.firstAddedCardId);
        }
      } else {
        showToast(res.message || '已到达最新章节。', 'info');
      }
    } finally {
      setLoadingMoreWebnovel(false);
    }
  }, [book, loadingMoreWebnovel, loadMoreWebnovelChapters, showToast]);

  const webnovelContinuationProp = useMemo(
    () =>
      webnovelContinuationInfo?.hasMore
        ? {
            loadedChapters: webnovelContinuationInfo.loadedChapters,
            totalChapters: webnovelContinuationInfo.totalChapters,
            hasMore: webnovelContinuationInfo.hasMore,
            loading: loadingMoreWebnovel,
            error: webnovelContinuationError,
            onLoadMore: () => void handleLoadMoreWebnovelChapters(),
          }
        : null,
    [
      webnovelContinuationInfo,
      loadingMoreWebnovel,
      webnovelContinuationError,
      handleLoadMoreWebnovelChapters,
    ]
  );

  const flatSections = useMemo<FlatBookSection[]>(() => {
    if (!book) return [];
    const list: FlatBookSection[] = [];
    let globalIdx = 0;
    for (const chapter of book.chapters) {
      for (let i = 0; i < chapter.cards.length; i += 1) {
        list.push({
          card: chapter.cards[i]!,
          chapter,
          globalIndex: globalIdx,
          indexInChapter: i,
        });
        globalIdx += 1;
      }
    }
    return list;
  }, [book]);

  const webnovelTocEntries = useMemo(
    () => (book ? buildWebnovelTocEntries(book.chapters, webnovelDirectory) : []),
    [book, webnovelDirectory]
  );

  const bookmarkedCardIdSet = useMemo(() => {
    const ids = new Set<string>(savedBookProgress?.bookmarkedCardIds ?? []);
    return ids;
  }, [savedBookProgress?.bookmarkedCardIds]);
  const completedCardIdSet = useMemo(() => {
    return new Set<string>(savedBookProgress?.completedCardIds ?? []);
  }, [savedBookProgress?.completedCardIds]);

  // ---- 核心修复：单次初始定位 Ref + 续读滚动位置恢复守卫 ----
  const initialPositionedBookIdRef = useRef<string | null>(null);
  const lastHandledCardIdParamRef = useRef<string | null>(null);
  const lastHandledChapterIndexParamRef = useRef<string | null>(null);
  const lastHandledOpenTocKeyRef = useRef<string | null>(null);
  const pendingRestoreScrollOffsetRef = useRef<number | null>(null);
  const pendingRestoreCardIdRef = useRef<string | null>(null);
  const initialRestoreReadyRef = useRef<boolean>(false);
  const ignoreZeroScrollUntilRef = useRef<number>(0);

  const [selectedCardId, setSelectedCardId] = useState<string | null>(() => {
    const paramId = rawCardId?.trim();
    if (paramId) return paramId;
    if (rawBookId) {
      const persistedId =
        useAppStore.getState().readingProgressByBook[rawBookId]?.cardId?.trim();
      if (persistedId) return persistedId;
    }
    return null;
  });
  selectedCardIdRef.current = selectedCardId;

  useEffect(() => {
    if (!book || flatSections.length === 0) return;

    const paramId = rawCardId?.trim() || '';
    const hasExplicitCardParamChange =
      paramId.length > 0 && paramId !== lastHandledCardIdParamRef.current;

    const rawChapIdxStr = rawChapterIndex?.trim() || '';
    const parsedChapterIndex = /^\d+$/.test(rawChapIdxStr)
      ? Number.parseInt(rawChapIdxStr, 10)
      : null;
    const chapterParamKey =
      parsedChapterIndex !== null ? `${book.id}::${parsedChapterIndex}` : '';
    const hasExplicitChapterParamChange =
      chapterParamKey.length > 0 &&
      chapterParamKey !== lastHandledChapterIndexParamRef.current;
    const chapterIndexCardId = chapterStart(book.chapters, parsedChapterIndex);

    const persisted = useAppStore.getState().readingProgressByBook[book.id];
    const persistedCardId = persisted?.cardId?.trim() || '';
    const persistedOffset =
      typeof persisted?.scrollOffset === 'number' &&
      Number.isFinite(persisted.scrollOffset) &&
      persisted.scrollOffset > 0
        ? Math.round(persisted.scrollOffset)
        : 0;

    if (
      hasExplicitCardParamChange &&
      flatSections.some((sec) => sec.card.id === paramId)
    ) {
      initialPositionedBookIdRef.current = book.id;
      lastHandledCardIdParamRef.current = paramId;
      lastHandledChapterIndexParamRef.current = chapterParamKey || null;
      if (paramId === persistedCardId && persistedOffset > 0) {
        pendingRestoreScrollOffsetRef.current = persistedOffset;
        pendingRestoreCardIdRef.current = paramId;
        initialRestoreReadyRef.current = false;
      } else {
        pendingRestoreScrollOffsetRef.current = null;
        pendingRestoreCardIdRef.current = null;
      }
      setSelectedCardId(paramId);
      return;
    }

    if (
      hasExplicitChapterParamChange &&
      chapterIndexCardId.length > 0 &&
      flatSections.some((sec) => sec.card.id === chapterIndexCardId)
    ) {
      initialPositionedBookIdRef.current = book.id;
      lastHandledChapterIndexParamRef.current = chapterParamKey;
      if (chapterIndexCardId === persistedCardId && persistedOffset > 0) {
        pendingRestoreScrollOffsetRef.current = persistedOffset;
        pendingRestoreCardIdRef.current = chapterIndexCardId;
        initialRestoreReadyRef.current = false;
      } else {
        pendingRestoreScrollOffsetRef.current = null;
        pendingRestoreCardIdRef.current = null;
      }
      setSelectedCardId(chapterIndexCardId);
      return;
    }

    // 同一本书已定位过时，刷新 bookShelf / 切换书签绝不重置位置
    if (initialPositionedBookIdRef.current === book.id) {
      setSelectedCardId((prev) => {
        if (prev && flatSections.some((sec) => sec.card.id === prev)) {
          return prev;
        }
        return flatSections[0]?.card.id ?? null;
      });
      return;
    }

    // 首次进入该书：按 URL cardId > chapterIndex > 持久化进度 > 续读推荐 > 首节 定位一次
    const candidates = [
      paramId,
      chapterIndexCardId,
      persistedCardId,
      book.readingContinueCard?.id ?? '',
      book.continueCard?.id ?? '',
      flatSections[0]?.card.id ?? '',
    ];
    const resolvedCardId =
      candidates.find(
        (id) => id.length > 0 && flatSections.some((sec) => sec.card.id === id)
      ) ??
      flatSections[0]?.card.id ??
      null;

    initialPositionedBookIdRef.current = book.id;
    lastHandledCardIdParamRef.current = paramId || null;
    lastHandledChapterIndexParamRef.current = chapterParamKey || null;

    if (
      resolvedCardId &&
      resolvedCardId === persistedCardId &&
      persistedOffset > 0
    ) {
      pendingRestoreScrollOffsetRef.current = persistedOffset;
      pendingRestoreCardIdRef.current = resolvedCardId;
      initialRestoreReadyRef.current = false;
    } else {
      pendingRestoreScrollOffsetRef.current = null;
      pendingRestoreCardIdRef.current = null;
    }

    setSelectedCardId(resolvedCardId);
  }, [book, rawCardId, rawChapterIndex, flatSections]);

  const activeSection = useMemo<FlatBookSection | null>(() => {
    if (flatSections.length === 0) return null;
    if (selectedCardId) {
      const matched = flatSections.find(
        (sec) => sec.card.id === selectedCardId
      );
      if (matched) return matched;
    }
    return flatSections[0] ?? null;
  }, [flatSections, selectedCardId]);

  const activeCard = activeSection?.card ?? null;
  const activeChapter = activeSection?.chapter ?? null;
  const activeGlobalIndex = activeSection?.globalIndex ?? 0;

  // 在线网文阅读当前章时，后台错峰静默预取后 2 章到内存缓存（不改 store，避免中途闪烁重载）
  useEffect(() => {
    if (!book || !webnovelDirectory || !activeChapter) return;
    const next1 = activeChapter.chapterIndex + 1;
    const next2 = activeChapter.chapterIndex + 2;
    const timers: ReturnType<typeof setTimeout>[] = [];
    if (next1 <= webnovelDirectory.totalChapters) {
      timers.push(setTimeout(() => {
        prefetchWebnovelChapter(book.id, next1);
      }, 350));
    }
    if (next2 <= webnovelDirectory.totalChapters) {
      timers.push(setTimeout(() => {
        prefetchWebnovelChapter(book.id, next2);
      }, 1100));
    }
    return () => {
      timers.forEach((t) => clearTimeout(t));
    };
  }, [book, webnovelDirectory, activeChapter, prefetchWebnovelChapter]);

  const nextUnloadedWebnovelChapter = useMemo(() => {
    if (!book || !webnovelDirectory || !activeChapter) return null;
    const isLastSectionOfChapter =
      !flatSections[activeGlobalIndex + 1] ||
      flatSections[activeGlobalIndex + 1]!.chapter.chapterIndex !== activeChapter.chapterIndex;
    if (!isLastSectionOfChapter) return null;
    const nextIdx = activeChapter.chapterIndex + 1;
    if (nextIdx > webnovelDirectory.totalChapters) return null;
    const alreadyLoaded = book.chapters.some(
      (ch) => ch.chapterIndex === nextIdx && ch.cards.length > 0
    );
    if (alreadyLoaded) return null;
    const dirEntry = webnovelDirectory.chapters.find((c) => c.index === nextIdx);
    return {
      index: nextIdx,
      title: dirEntry?.title || `第 ${nextIdx} 章`,
    };
  }, [book, webnovelDirectory, activeChapter, flatSections, activeGlobalIndex]);

  const prevUnloadedWebnovelChapter = useMemo(() => {
    if (!book || !webnovelDirectory || !activeChapter) return null;
    const isFirstSectionOfChapter =
      activeGlobalIndex <= 0 ||
      flatSections[activeGlobalIndex - 1]!.chapter.chapterIndex !== activeChapter.chapterIndex;
    if (!isFirstSectionOfChapter) return null;
    const prevIdx = activeChapter.chapterIndex - 1;
    if (prevIdx < 1) return null;
    const alreadyLoaded = book.chapters.some(
      (ch) => ch.chapterIndex === prevIdx && ch.cards.length > 0
    );
    if (alreadyLoaded) return null;
    const dirEntry = webnovelDirectory.chapters.find((c) => c.index === prevIdx);
    return {
      index: prevIdx,
      title: dirEntry?.title || `第 ${prevIdx} 章`,
    };
  }, [book, webnovelDirectory, activeChapter, flatSections, activeGlobalIndex]);

  const prevSection =
    activeGlobalIndex > 0 ? flatSections[activeGlobalIndex - 1]! : null;
  const nextSection =
    activeGlobalIndex >= 0 && activeGlobalIndex < flatSections.length - 1
      ? flatSections[activeGlobalIndex + 1]!
      : null;

  const isActiveCardBookmarked = activeCard
    ? bookmarkedCardIdSet.has(activeCard.id)
    : false;
  const isActiveCardCompleted = activeCard
    ? completedCardIdSet.has(activeCard.id)
    : false;

  // ---- UI 弹窗与局部态 ----
  const [tocOpen, setTocOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchHit, setSearchHit] = useState<{
    bookId: string;
    cardId: string;
    index: number;
    query: string;
    hits: readonly BookSearchHitRef[];
    hitIndex: number;
    scope: BookSearchScope;
  } | null>(null);
  const activeBookSearch =
    searchHit && searchHit.bookId === book?.id ? searchHit : null;
  const located =
    activeBookSearch && activeBookSearch.cardId === activeCard?.id
      ? activeBookSearch
      : null;
  const [typographyOpen, setTypographyOpen] = useState(false);
  const keyboardVisible = useSoftKeyboardVisible();
  const [immersiveMode, setImmersiveMode] = useState(false);
  const [bubbleParaIdx, setBubbleParaIdx] = useState<number | null>(null);
  const [bubbleSelectedText, setBubbleSelectedText] = useState<string | null>(
    null
  );
  const [bubbleLeftOffset, setBubbleLeftOffset] = useState<number | null>(null);
  const immersiveModeRef = useRef(immersiveMode);
  immersiveModeRef.current = immersiveMode;
  const typographyOpenRef = useRef(typographyOpen);
  typographyOpenRef.current = typographyOpen;
  const bubbleParaIdxRef = useRef(bubbleParaIdx);
  bubbleParaIdxRef.current = bubbleParaIdx;
  const suppressSelectionUntilRef = useRef(0);
  const lastNativeParaTapTsRef = useRef(0);
  const progressWireRef = useRef<ReaderProgressWireHandle | null>(null);
  const [distilledPanelExpanded, setDistilledPanelExpanded] = useState(false);
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [noteDraft, setNoteDraft] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [noteSavedHintVisible, setNoteSavedHintVisible] = useState(false);
  const [markingUnderstood, setMarkingUnderstood] = useState(false);
  const [markingSectionRead, setMarkingSectionRead] = useState(false);
  const [togglingLocalOnly, setTogglingLocalOnly] = useState(false);
  const [unlockSectionId, setUnlockSectionId] = useState<string | null>(null);
  const [restoreHintVisible, setRestoreHintVisible] = useState(false);

  // 接线首页 ?openToc=1 自动打开章节目录抽屉（每次导航仅触发一次；独立漫画/Web Foliate 引擎由 initialTocOpen 接管，避免双目录叠加）
  useEffect(() => {
    if (!book) return;
    if (rawOpenToc === '1') {
      const tocKey = `${book.id}::${rawCardId ?? ''}::${rawOpenToc}`;
      if (lastHandledOpenTocKeyRef.current !== tocKey) {
        lastHandledOpenTocKeyRef.current = tocKey;
        setTypographyOpen(false);
        setImmersiveMode(false);
        if (!isComicBook(book) && Platform.OS !== 'web') {
          setTocOpen(true);
        }
      }
    } else {
      lastHandledOpenTocKeyRef.current = null;
    }
  }, [book, rawCardId, rawOpenToc]);

  // ---- 按章 AI 精炼状态 ----
  const [distillingChapter, setDistillingChapter] = useState(false);
  const [confirmRefineId, setConfirmRefineId] = useState<string | null>(null);
  const activeText = useAppStore((s) => s.activeEndpoint);
  const voiceEndpoint = useAppStore((s) => s.voiceEndpoint);
  const hasTextKey = useAppStore((s) => s.activeEndpointHasApiKey);
  const canRefine = Boolean(activeText && (!activeText.requiresApiKey || hasTextKey));
  const distillAbortRef = useRef<AbortController | null>(null);

  // ---- 划词 / 选段问 AI 状态（冻结不可变来源快照 askAiSource，彻底杜绝自动翻节越权） ----
  const [askAiVisible, setAskAiVisible] = useState(false);
  const [askAiSource, setAskAiSource] = useState<AskAiPassageSource | null>(
    null
  );
  const [askAiPassage, setAskAiPassage] = useState('');
  const [askAiSelectedParaIdx, setAskAiSelectedParaIdx] = useState<number | null>(
    null
  );
  const [askAiAction, setAskAiAction] = useState<ReaderAskAction>('explain');
  const [askAiLoading, setAskAiLoading] = useState(false);
  const [askAiAnswer, setAskAiAnswer] = useState<string | null>(null);
  const [askAiUsedOnline, setAskAiUsedOnline] = useState(false);
  const [askAiCrossMatches, setAskAiCrossMatches] = useState<
    CrossBookViewpointItem[]
  >([]);
  const [askAiError, setAskAiError] = useState<string | null>(null);
  const askAiAbortRef = useRef<AbortController | null>(null);

  // ---- AI 听书状态（接线 createBookReaderTtsController） ----
  const ttsControllerRef = useRef<BookReaderTtsController | null>(null);
  const startDeviceNarrationRef = useRef<(paragraphIndex: number) => void>(() => {});
  const [readOptions, setReadOptions] = useState(false);
  const [connectForReading, setConnectForReading] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const readerFocusedRef = useRef(false);
  const onlineCardRef = useRef<string | null>(null);
  const onlineNarrationGuardRef = useRef<(() => boolean) | null>(null);
  const narrationSessionRef = useRef<OnlineNarrationSession | null>(null);
  const chapterBatchesRef = useRef<ChapterNarrationBatch[] | null>(null);
  const activeChapterBatchIndexRef = useRef<number>(0);
  const lastReportedChapterParaRef = useRef<number>(-1);
  const preferredNarrationEngine = useAppStore(
    (s) => s.voicePreferences.bookNarrationEngine ?? 'tts_stream'
  );
  const preferredNarrationScope = useAppStore(
    (s) => s.voicePreferences.bookNarrationScope ?? 'chapter'
  );
  const voiceName = useAppStore(
    s =>
      s.voicePreferences.geminiLiveVoiceId?.trim() ||
      s.voicePreferences.geminiVoiceName ||
      DEFAULT_FEATURED_LIVE_VOICE
  );
  useFocusEffect(useCallback(() => {
    readerFocusedRef.current = true;
    const pause = () => ttsControllerRef.current?.pause();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') pause();
    });
    const onVisibility = () => { if (document.hidden) pause(); };
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibility);
    return () => {
      readerFocusedRef.current = false;
      subscription.remove();
      distillAbortRef.current?.abort();
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibility);
      pause();
    };
  }, []));
  const [audiobookOpen, setAudiobookOpen] = useState(false);
  const [audiobookState, setAudiobookState] =
    useState<AudiobookPlaybackState>('idle');
  const [audiobookParagraphIndex, setAudiobookParagraphIndex] = useState(0);
  const audiobookParagraphIndexRef = useRef(0);
  audiobookParagraphIndexRef.current = audiobookParagraphIndex;
  const [audiobookCompleted, setAudiobookCompleted] = useState(false);
  const [readOptionsMessage, setReadOptionsMessage] = useState<string>('');
  const [readOptionsResumeIndex, setReadOptionsResumeIndex] = useState<number | null>(null);
  const [locateSpeakingNonce, setLocateSpeakingNonce] = useState(0);
  const [webSpeakingOffPage, setWebSpeakingOffPage] = useState(false);
  const pendingNextSectionStartRef = useRef<{
    cardId: string;
    kind: 'online' | 'device';
    engine?: BookNarrationEngine;
    scope?: BookNarrationScope;
  } | null>(null);
  // 记录阅读器当前可视页的首段索引，点「朗读」时从用户当前看到的页面起读，而非每次跳回章节开头
  const [visiblePageParagraph, setVisiblePageParagraph] = useState<{
    cardId: string;
    index: number;
  } | null>(null);
  const visiblePageParagraphRef = useRef<{
    cardId: string;
    index: number;
  } | null>(null);
  const saveAnchor = useReaderAnchor(book?.id);
  const handleVisibleParagraphChange = useCallback(
    (cardId: string, paragraphIndex: number, offset = 0) => {
      if (!Number.isFinite(paragraphIndex) || paragraphIndex < 0) return;
      const safeIdx = Math.floor(paragraphIndex);
      saveAnchor(cardId, safeIdx, offset);
      const prev = visiblePageParagraphRef.current;
      if (prev && prev.cardId === cardId && prev.index === safeIdx) return;
      const next = { cardId, index: safeIdx };
      visiblePageParagraphRef.current = next;
      setVisiblePageParagraph(next);
    },
    [saveAnchor]
  );
  const alignedInitialAudiobookRate = useMemo<BookReaderTtsRate>(
    () => resolveNearestBookReaderTtsRate(preferredTtsRate),
    [preferredTtsRate]
  );
  const hasManualAudiobookRateOverrideRef = useRef<boolean>(false);
  const [audiobookRate, setAudiobookRate] = useState<AudiobookRate>(() =>
    resolveNearestBookReaderTtsRate(preferredTtsRate)
  );

  useEffect(() => {
    if (hasManualAudiobookRateOverrideRef.current) return;
    setAudiobookRate(alignedInitialAudiobookRate);
    ttsControllerRef.current?.setRate(alignedInitialAudiobookRate);
  }, [alignedInitialAudiobookRate]);
  const [audiobookSleepOption, setAudiobookSleepOption] =
    useState<AudiobookSleepOption>(null);
  const [remainingSleepMinutes, setRemainingSleepMinutes] = useState<
    number | null
  >(null);

  // ---- 滚动、完读检测与微动效 Refs ----
  const scrollViewRef = useRef<React.ComponentRef<typeof ScrollView> | null>(
    null
  );
  const currentScrollOffsetRef = useRef<number>(0);
  const audioFollow = audiobookOpen && audiobookState !== 'idle';
  const focusIndex = audioFollow ? audiobookParagraphIndex : located?.index;
  const following = useReadingFollow({
    scroll: scrollViewRef, offset: currentScrollOffsetRef, cardId: activeCard?.id,
    paragraph: focusIndex ?? 0, reduced: reduceMotion, immersive: immersiveMode,
    active: focusIndex !== undefined && !searchOpen,
    layoutKey: [width, height, readerFontSize, readerLineHeight, readerFontFamily, keyboardVisible].join('/'),
  });
  const scrollSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const restoreFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const restoreHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reachedBottomMarkedCardIdRef = useRef<string | null>(null);
  const chapterFadeAnim = useRef(new Animated.Value(1)).current;
  const bookmarkScaleAnim = useRef(new Animated.Value(1)).current;
  const restoreHintOpacity = useRef(new Animated.Value(0)).current;
  const depthScaleAnim = useRef(new Animated.Value(1)).current;

  const anySheetOpen = (askAiVisible && askAiSource !== null) || tocOpen;
  useEffect(() => {
    const targetScale = anySheetOpen ? 0.955 : 1;
    if (reduceMotion) {
      depthScaleAnim.setValue(targetScale);
      return;
    }
    Animated.timing(depthScaleAnim, {
      toValue: targetScale,
      duration: 280,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [anySheetOpen, depthScaleAnim, reduceMotion]);

  const latestPositionContextRef = useRef<{
    bookId: string;
    cardId: string;
    chapterIndex: number;
    chapterTitle: string;
    saveBookReadingPosition: typeof saveBookReadingPosition;
  } | null>(null);
  if (book && activeCard && activeChapter) {
    latestPositionContextRef.current = {
      bookId: book.id,
      cardId: activeCard.id,
      chapterIndex: activeChapter.chapterIndex,
      chapterTitle: activeChapter.chapterTitle,
      saveBookReadingPosition,
    };
  }

  // ---- 原文段落拆分、展示层标题去重与 Markdown # 清理 ----
  const { displayed: displayRawParagraphs, core: curatedCoreParagraphs, paragraphs: readableParagraphs } =
    useMemo(() => {
      if (!book || !activeCard || !activeChapter) return { displayed: [], core: [], paragraphs: [] };
      return sectionReadingContent(activeCard,
        [book.title, activeCard.title, activeChapter.chapterTitle, formatChapterHeading(activeChapter)]);
    }, [book?.title, activeCard, activeChapter]);
  const hasRawSourceText = displayRawParagraphs.length > 0;

  const sectionReadingNotes = useMemo(() => {
    if (!book || !activeCard) return [];
    return readingNotes.filter(
      (n) => n.bookId === book.id && n.cardId === activeCard.id
    );
  }, [book, activeCard, readingNotes]);

  const showRestorePositionHint = useCallback(() => {
    if (restoreHintTimerRef.current) {
      clearTimeout(restoreHintTimerRef.current);
      restoreHintTimerRef.current = null;
    }
    setRestoreHintVisible(true);
    if (reduceMotion) {
      restoreHintOpacity.setValue(1);
      restoreHintTimerRef.current = setTimeout(() => {
        setRestoreHintVisible(false);
        restoreHintOpacity.setValue(0);
      }, 1800);
      return;
    }
    restoreHintOpacity.setValue(0);
    Animated.timing(restoreHintOpacity, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
    restoreHintTimerRef.current = setTimeout(() => {
      Animated.timing(restoreHintOpacity, {
        toValue: 0,
        duration: 280,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }).start(({ finished }) => {
        if (finished) {
          setRestoreHintVisible(false);
        }
      });
    }, 1520);
  }, [reduceMotion, restoreHintOpacity]);

  const applyPendingScrollRestore = useCallback(
    (contentHeight?: number) => {
      const targetOffset = pendingRestoreScrollOffsetRef.current;
      const targetCardId = pendingRestoreCardIdRef.current;
      const currentCtx = latestPositionContextRef.current;
      if (
        targetOffset === null ||
        targetOffset <= 0 ||
        !targetCardId ||
        !currentCtx ||
        currentCtx.cardId !== targetCardId
      ) {
        return false;
      }
      if (typeof contentHeight === 'number' && contentHeight < 120) {
        return false;
      }

      pendingRestoreScrollOffsetRef.current = null;
      pendingRestoreCardIdRef.current = null;
      if (restoreFallbackTimerRef.current) {
        clearTimeout(restoreFallbackTimerRef.current);
        restoreFallbackTimerRef.current = null;
      }

      const clampedTarget =
        typeof contentHeight === 'number' && contentHeight > 0
          ? Math.max(0, Math.min(targetOffset, Math.round(contentHeight)))
          : targetOffset;

      currentScrollOffsetRef.current = clampedTarget;
      ignoreZeroScrollUntilRef.current = Date.now() + 260;
      scrollViewRef.current?.scrollTo({ y: clampedTarget, animated: false });
      initialRestoreReadyRef.current = true;
      showRestorePositionHint();
      return true;
    },
    [showRestorePositionHint]
  );

  // 当 selectedCardId 变化（无论手动翻节还是听书自动翻节）时，立刻中止在途问答并关闭旧弹窗
  const lastAskAiGuardCardIdRef = useRef<string | null>(selectedCardId);
  useEffect(() => {
    if (selectedCardId === lastAskAiGuardCardIdRef.current) return;
    lastAskAiGuardCardIdRef.current = selectedCardId;
    askAiAbortRef.current?.abort();
    setAskAiVisible(false);
    setAskAiLoading(false);
    setBubbleParaIdx(null);
    setBubbleSelectedText(null);
    progressWireRef.current?.setRatio(0);
    setAskAiSelectedParaIdx(null);
    setAskAiSource(null);
  }, [selectedCardId]);

  // 仅在 activeCard?.id 真正切换时才初始化批注草稿/收起态与播放切章轻淡入（滚动保存与书签切换绝不重置）
  const lastNoteInitCardIdRef = useRef<string | null>(null);
  const lastFadeCardIdRef = useRef<string | null>(null);
  useEffect(() => {
    const currentCardId = activeCard?.id ?? null;
    if (!activeCard || !currentCardId) return;

    if (lastNoteInitCardIdRef.current !== currentCardId) {
      lastNoteInitCardIdRef.current = currentCardId;
      setNoteDraft(activeCard.userNote ?? '');
      setNoteExpanded(Boolean(activeCard.userNote?.trim().length));
      setDistilledPanelExpanded(false);
      setAskAiSelectedParaIdx(null);
      setNoteSavedHintVisible(false);
    }

    if (lastFadeCardIdRef.current !== currentCardId) {
      const hadPreviousCard = lastFadeCardIdRef.current !== null;
      lastFadeCardIdRef.current = currentCardId;
      if (!reduceMotion && hadPreviousCard) {
        chapterFadeAnim.setValue(0.35);
        Animated.timing(chapterFadeAnim, {
          toValue: 1,
          duration: 200,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: Platform.OS !== 'web',
        }).start();
      } else {
        chapterFadeAnim.setValue(1);
      }
    }
  }, [activeCard, chapterFadeAnim, reduceMotion]);

  // 切节时的位置记录与续读滚动恢复（严格遵循 markRead: false 且恢复前不写回 0）
  const lastRecordedSectionKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!book || !activeCard || !activeChapter) return;
    // 首次定位未完成前绝不把默认首节（第一章）写回持久化阅读进度
    if (initialPositionedBookIdRef.current !== book.id) return;

    const sectionKey = `${book.id}::${activeCard.id}`;
    if (lastRecordedSectionKeyRef.current === sectionKey) return;
    lastRecordedSectionKeyRef.current = sectionKey;

    markCardStudied(activeCard.id);
    following.manualCard.current = undefined;
    reachedBottomMarkedCardIdRef.current = null;

    const hasPendingRestoreForThisCard =
      pendingRestoreScrollOffsetRef.current !== null &&
      pendingRestoreScrollOffsetRef.current > 0 &&
      pendingRestoreCardIdRef.current === activeCard.id;

    if (hasPendingRestoreForThisCard) {
      // 在续读位置真正恢复就绪前，严禁把 scrollOffset: 0 写回 store
      initialRestoreReadyRef.current = false;
      if (restoreFallbackTimerRef.current) {
        clearTimeout(restoreFallbackTimerRef.current);
      }
      const rafId =
        typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame(() => {
              // 兜底短延迟，等 ScrollView 内容完成布局
              restoreFallbackTimerRef.current = setTimeout(() => {
                if (!applyPendingScrollRestore()) {
                  initialRestoreReadyRef.current = true;
                }
              }, 160);
            })
          : null;
      if (rafId === null) {
        restoreFallbackTimerRef.current = setTimeout(() => {
          if (!applyPendingScrollRestore()) {
            initialRestoreReadyRef.current = true;
          }
        }, 160);
      }
      return;
    }

    currentScrollOffsetRef.current = 0;
    initialRestoreReadyRef.current = true;
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    void saveBookReadingPosition({
      bookId: book.id,
      cardId: activeCard.id,
      chapterIndex: activeChapter.chapterIndex,
      chapterTitle: activeChapter.chapterTitle,
      scrollOffset: 0,
      markRead: false,
    });
  }, [
    book,
    activeCard,
    activeChapter,
    applyPendingScrollRestore,
    markCardStudied,
    saveBookReadingPosition,
  ]);

  // 组件卸载清理：同步保存最后阅读偏移、停止听书、取消进行中的 AI 提问与单章精炼、清理所有定时器
  useEffect(() => {
    return () => {
      if (scrollSaveTimerRef.current) {
        clearTimeout(scrollSaveTimerRef.current);
      }
      if (restoreFallbackTimerRef.current) {
        clearTimeout(restoreFallbackTimerRef.current);
      }
      if (restoreHintTimerRef.current) {
        clearTimeout(restoreHintTimerRef.current);
      }
      if (noteSavedTimerRef.current) {
        clearTimeout(noteSavedTimerRef.current);
      }
      if (initialRestoreReadyRef.current && latestPositionContextRef.current) {
        const ctx = latestPositionContextRef.current;
        void ctx.saveBookReadingPosition({
          bookId: ctx.bookId,
          cardId: ctx.cardId,
          chapterIndex: ctx.chapterIndex,
          chapterTitle: ctx.chapterTitle,
          scrollOffset: Math.max(0, Math.round(currentScrollOffsetRef.current)),
          markRead: false,
        });
      }
      askAiAbortRef.current?.abort();
      distillAbortRef.current?.abort();
      ttsControllerRef.current?.dispose();
    };
  }, []);

  // 定时刷新听书倒计时剩余分钟
  useEffect(() => {
    if (
      !audiobookOpen ||
      audiobookState !== 'playing' ||
      typeof audiobookSleepOption !== 'number'
    ) {
      if (typeof audiobookSleepOption !== 'number') {
        setRemainingSleepMinutes(null);
      }
      return;
    }
    const updateRemaining = () => {
      const snap = ttsControllerRef.current?.getSnapshot();
      if (snap && typeof snap.sleepRemainingSec === 'number') {
        setRemainingSleepMinutes(snap.sleepRemainingSec / 60);
      } else {
        setRemainingSleepMinutes(null);
      }
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [audiobookOpen, audiobookState, audiobookSleepOption]);

  // 用于听书播完自动续读下一节的最新引用
  const nextSectionRef = useRef<FlatBookSection | null>(nextSection);
  nextSectionRef.current = nextSection;
  const sleepOptionRef = useRef<AudiobookSleepOption>(audiobookSleepOption);
  sleepOptionRef.current = audiobookSleepOption;
  const autoPlayNextAfterSwitchRef = useRef<boolean>(false);
  const speakingCardRef = useRef<{ bookId: string; cardId: string } | null>(
    null
  );

  const isCurrentChapterLocalOnly = Boolean(
    book?.privacyScope === 'all_local' ||
      activeCard?.localOnly === true ||
      (activeChapter &&
        activeChapter.cards.length > 0 &&
        activeChapter.cards.every((c) => c.localOnly === true))
  );

  const narrationBookId = book?.id;
  const narrationCardId = activeCard?.id;
  const canSendReadingSection = useCallback(() => {
    if (!readerFocusedRef.current || AppState.currentState === 'background' ||
        (typeof document !== 'undefined' && document.hidden)) return false;
    const current = latestPositionContextRef.current;
    if (!narrationBookId || !narrationCardId || current?.bookId !== narrationBookId ||
        current.cardId !== narrationCardId) return false;
    const latestBook = useAppStore.getState().getBookById(narrationBookId);
    const latestSection = latestBook?.chapters
      .find((chapter) => chapter.chapterIndex === current.chapterIndex)
      ?.cards.find((card) => card.id === narrationCardId);
    return latestBook?.privacyScope !== 'all_local' && !!activeCard && !!latestSection &&
      latestSection.localOnly !== true && hasSameReadingSource(latestSection, activeCard);
  }, [narrationBookId, narrationCardId, activeCard]);

  const beforeSendOnline = useCallback(async () => {
    if (!activeCard || !canSendReadingSection()) return false;
    const latest = await getAppRuntime().repository.knowledgeRepo.getItem(activeCard.id);
    return !!latest && latest.localOnly !== true && hasSameReadingSource(latest, activeCard) &&
      canSendReadingSection();
  }, [canSendReadingSection, activeCard]);

  const handleCloseAudiobook = useCallback(() => {
    autoPlayNextAfterSwitchRef.current = false;
    pendingNextSectionStartRef.current = null;
    speakingCardRef.current = null;
    lastReportedChapterParaRef.current = -1;
    ttsControllerRef.current?.dispose();
    ttsControllerRef.current = null;
    onlineCardRef.current = null;
    onlineNarrationGuardRef.current = null;
    narrationSessionRef.current = null;
    chapterBatchesRef.current = null;
    setBuffering(false);
    setAudiobookCompleted(false);
    setWebSpeakingOffPage(false);
    setAudiobookOpen(false);
    setAudiobookState('idle');
    setAudiobookParagraphIndex(0);
  }, []);

  useEffect(() => {
    const checkActiveNarration = () => {
      if (onlineNarrationGuardRef.current?.() === false) handleCloseAudiobook();
    };
    checkActiveNarration();
    return useAppStore.subscribe((current, previous) => {
      if (current.bookShelf !== previous.bookShelf || current.voiceEndpoint !== previous.voiceEndpoint ||
          current.voicePreferences.channel !== previous.voicePreferences.channel ||
          current.hasVoiceApiKey !== previous.hasVoiceApiKey) checkActiveNarration();
    });
  }, [handleCloseAudiobook, narrationBookId, narrationCardId]);

  const startSpeakingFromIndex = useCallback(
    (
      paragraphs: readonly string[],
      startIdx: number,
      rate: AudiobookRate,
      options?: {
        chapterBatches?: ChapterNarrationBatch[] | null;
      }
    ) => {
      const ctrl = ttsControllerRef.current;
      if (!ctrl || paragraphs.length === 0) return;

      const ctx = latestPositionContextRef.current;
      lastReportedChapterParaRef.current = -1;
      setAudiobookCompleted(false);
      speakingCardRef.current = ctx
        ? { bookId: ctx.bookId, cardId: ctx.cardId }
        : null;
      if (onlineNarrationGuardRef.current?.() === false) {
        handleCloseAudiobook();
        return;
      }
      const latestBook = ctx ? useAppStore.getState().getBookById(ctx.bookId) : null;
      const latestCard = latestBook?.chapters.find(chapter => chapter.chapterIndex === ctx?.chapterIndex)
        ?.cards.find(card => card.id === ctx?.cardId);
      const effectiveLocalOnly = !onlineCardRef.current &&
        (isCurrentChapterLocalOnly || latestBook?.privacyScope === 'all_local' || latestCard?.localOnly === true);
      const activeBatches =
        options?.chapterBatches !== undefined
          ? options.chapterBatches
          : chapterBatchesRef.current;
      const isBatchPlayback = Boolean(activeBatches && activeBatches.length > 0);
      const playbackTexts = isBatchPlayback
        ? activeBatches!.map((b) => b.text)
        : paragraphs;
      const playbackStartIndex = isBatchPlayback
        ? Math.max(0, Math.min(startIdx, activeBatches!.length - 1))
        : startIdx;

      ctrl.startParagraphs(playbackTexts, {
        startIndex: playbackStartIndex,
        rate,
        language: 'zh-CN',
        requireLocalVoiceOnly: effectiveLocalOnly,
        onParagraphChange: (idx) => {
          if (isBatchPlayback && activeBatches) {
            activeChapterBatchIndexRef.current = idx;
            const batch = activeBatches[idx];
            const mappedPara = batch?.startParagraphIndex ?? 0;
            if (ctx && latestPositionContextRef.current?.cardId === ctx.cardId) {
              void ctx.saveBookReadingPosition({
                ...ctx,
                listeningParagraph: mappedPara,
              });
            }
            audiobookParagraphIndexRef.current = mappedPara;
            setAudiobookParagraphIndex(mappedPara);
            return;
          }
          if (ctx && latestPositionContextRef.current?.cardId === ctx.cardId) {
            void ctx.saveBookReadingPosition({ ...ctx, listeningParagraph: idx });
          }
          setAudiobookParagraphIndex(idx);
        },
        onStateChange: (nextState) => {
          setAudiobookState(nextState);
        },
        onComplete: () => {
          // 真实读完时机 3：AI 听书朗读完本节最后一段触发 onComplete，标记该节已读
          const finishedSpeaking = speakingCardRef.current;
          const lastParaIdx = Math.max(0, paragraphs.length - 1);
          if (ctx && latestPositionContextRef.current?.cardId === ctx.cardId) {
            void ctx.saveBookReadingPosition({ ...ctx, listeningParagraph: lastParaIdx, markRead: true });
          } else if (finishedSpeaking) {
            void markBookCardRead(
              finishedSpeaking.bookId,
              finishedSpeaking.cardId
            );
          }

          if (onlineCardRef.current || sleepOptionRef.current === 'chapter_end') {
            setAudiobookSleepOption(null);
            setRemainingSleepMinutes(null);
            setAudiobookCompleted(true);
            showToast('本节已读完', 'success');
            return;
          }
          const upcoming = nextSectionRef.current;
          if (upcoming) {
            autoPlayNextAfterSwitchRef.current = true;
            setSelectedCardId(upcoming.card.id);
          } else {
            setAudiobookCompleted(true);
            showToast('最后一节已读完', 'success');
          }
        },
        onError: (msg) => {
          const session = narrationSessionRef.current;
          const failedParagraph = chapterBatchesRef.current
            ? audiobookParagraphIndexRef.current
            : ctrl.getSnapshot().currentIndex;
          handleCloseAudiobook();
          if (session && ctx && latestPositionContextRef.current?.cardId === ctx.cardId) {
            const recovery = narrationRecovery(session, msg, failedParagraph);
            if (recovery.openAI && Platform.OS !== 'web') {
              Alert.alert(recovery.title, recovery.detail, [
                { text: '取消', style: 'cancel' },
                {
                  text: '使用设备语音',
                  onPress: () => {
                    const current = latestPositionContextRef.current;
                    if (!readerFocusedRef.current || !current || ttsControllerRef.current ||
                        current.bookId !== ctx.bookId || current.cardId !== ctx.cardId) return;
                    startDeviceNarrationRef.current(recovery.index);
                  },
                },
              ]);
              return;
            }
            // React Native Web 的 Alert.alert 不显示弹窗，直接打开带断点和设备语音的面板。
            setReadOptionsMessage(`${recovery.title}\n${recovery.detail}`);
            setReadOptionsResumeIndex(recovery.index);
            setReadOptions(true);
            return;
          }
          showToast(
            msg ||
              (isCurrentChapterLocalOnly
                ? '当前章节为仅本机保护，未检测到本机离线中文语音包，已暂停朗读仅显示文字。'
                : '当前设备暂不支持 AI 听书朗读，请稍后再试'),
            'warning'
          );
        },
      });
    },
    [activeCard?.id, handleCloseAudiobook, isCurrentChapterLocalOnly, markBookCardRead, showToast]
  );

  // 自动续读下一节时在段落更新后无缝启动朗读
  useEffect(() => {
    if (!autoPlayNextAfterSwitchRef.current) return;
    if (!audiobookOpen || readableParagraphs.length === 0) return;
    autoPlayNextAfterSwitchRef.current = false;
    setAudiobookParagraphIndex(0);
    startSpeakingFromIndex(readableParagraphs, 0, audiobookRate);
  }, [
    activeCard?.id,
    audiobookOpen,
    audiobookRate,
    readableParagraphs,
    startSpeakingFromIndex,
  ]);

  const persistCurrentScrollOffset = useCallback(
    (offsetY: number) => {
      if (!initialRestoreReadyRef.current) return;
      if (!book || !activeCard || !activeChapter) return;
      const safeOffset = Math.max(0, Math.round(offsetY));
      if (safeOffset === 0 && Date.now() < ignoreZeroScrollUntilRef.current) {
        return;
      }
      currentScrollOffsetRef.current = safeOffset;
      void saveBookReadingPosition({
        bookId: book.id,
        cardId: activeCard.id,
        chapterIndex: activeChapter.chapterIndex,
        chapterTitle: activeChapter.chapterTitle,
        scrollOffset: safeOffset,
        markRead: false,
      });
    },
    [book, activeCard, activeChapter, saveBookReadingPosition]
  );

  const maybeMarkReadOnScrollBottom = useCallback(
    (nativeEvent: NativeScrollEvent) => {
      if (!initialRestoreReadyRef.current || !book || !activeCard || following.moving.current) return;
      const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
      // 只接受本节的主动阅读手势。自动定位、恢复滚动和上一节迟到的
      // onMomentumScrollEnd 都不能使新打开的小节被直接标成已读。
      if (following.manualCard.current !== activeCard.id || contentOffset.y <= 16) return;
      if (
        contentSize.height > 0 &&
        layoutMeasurement.height + contentOffset.y >= contentSize.height - 96
      ) {
        if (
          !completedCardIdSet.has(activeCard.id) &&
          reachedBottomMarkedCardIdRef.current !== activeCard.id
        ) {
          reachedBottomMarkedCardIdRef.current = activeCard.id;
          void markBookCardRead(book.id, activeCard.id);
        }
      }
    },
    [book, activeCard, completedCardIdSet, markBookCardRead, following.moving, following.manualCard]
  );

  const handleReaderScroll = (
    event: NativeSyntheticEvent<NativeScrollEvent>
  ) => {
    if (!initialRestoreReadyRef.current) return;
    const nativeEvent = event.nativeEvent;
    const y = Math.max(0, Math.round(nativeEvent.contentOffset.y));
    if (y === 0 && Date.now() < ignoreZeroScrollUntilRef.current) {
      return;
    }
    currentScrollOffsetRef.current = y;
    const maxScroll = Math.max(
      1,
      nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height
    );
    const nextRatio = Math.max(0, Math.min(1, y / maxScroll));
    progressWireRef.current?.setRatio(nextRatio);
    maybeMarkReadOnScrollBottom(nativeEvent);
    if (scrollSaveTimerRef.current) {
      clearTimeout(scrollSaveTimerRef.current);
    }
    scrollSaveTimerRef.current = setTimeout(() => {
      persistCurrentScrollOffset(currentScrollOffsetRef.current);
    }, 650);
  };

  const handleBack = () => {
    if (initialRestoreReadyRef.current && book && activeCard && activeChapter) {
      void saveBookReadingPosition({
        bookId: book.id,
        cardId: activeCard.id,
        chapterIndex: activeChapter.chapterIndex,
        chapterTitle: activeChapter.chapterTitle,
        scrollOffset: Math.max(0, Math.round(currentScrollOffsetRef.current)),
        markRead: false,
      });
    }
    setReadOptions(false);
    setConnectForReading(false);
    ttsControllerRef.current?.stop();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/knowledge' as Href);
    }
  };

  const handleNavigateToSection = (
    target: FlatBookSection,
    options?: { markPreviousRead?: boolean }
  ) => {
    if (!book) return;
    setSearchHit(null);
    if (scrollSaveTimerRef.current) clearTimeout(scrollSaveTimerRef.current);
    // 真实读完时机 1：仅点击「下一节」时把刚离开的上一节标为已读（绝不把刚进入的新一节标已读）
    if (options?.markPreviousRead && activeCard) {
      void markBookCardRead(book.id, activeCard.id);
    }
    askAiAbortRef.current?.abort();
    setAskAiVisible(false);
    setAskAiLoading(false);
    setAskAiSource(null);
    setAskAiSelectedParaIdx(null);
    pendingRestoreScrollOffsetRef.current = null;
    pendingRestoreCardIdRef.current = null;

    const wasPlaying = audiobookOpen && audiobookState === 'playing';
    if (audiobookOpen) {
      ttsControllerRef.current?.stop();
      setAudiobookParagraphIndex(0);
      autoPlayNextAfterSwitchRef.current = wasPlaying && !onlineCardRef.current;
      if (onlineCardRef.current) handleCloseAudiobook();
    }
    setSelectedCardId(target.card.id);
    setTocOpen(false);
    void saveBookReadingPosition({
      bookId: book.id,
      cardId: target.card.id,
      chapterIndex: target.chapter.chapterIndex,
      chapterTitle: target.chapter.chapterTitle,
      scrollOffset: 0,
      markRead: false,
    });
  };

  // 目录里点击章节或翻越章末：已缓存的直接打开；未缓存的实时单章按需加载（若命中预取缓存则 0ms 秒开）
  const handleOpenWebnovelChapter = async (chapterIndex: number) => {
    if (!book || openingWebnovelChapterIndex !== null || loadingMoreWebnovel) return;
    const target = Math.floor(chapterIndex);
    if (!Number.isFinite(target) || target < 1) return;
    const currentBook = useAppStore.getState().getBookById(book.id) ?? book;
    const existingChapter = currentBook.chapters.find(
      (chapter) => chapter.chapterIndex === target && chapter.cards.length > 0
    );
    if (existingChapter) {
      setTocOpen(false);
      handleNavigateToSection({
        card: existingChapter.cards[0]!,
        chapter: existingChapter,
        globalIndex: 0,
        indexInChapter: 0,
      });
      return;
    }
    setOpeningWebnovelChapterIndex(target);
    setWebnovelContinuationError(null);
    try {
      const res = await loadMoreWebnovelChapters(book.id, { targetChapterIndex: target });
      if (!res.ok) {
        const msg = res.message || '加载该章节失败，请稍后重试。';
        setWebnovelContinuationError(msg);
        showToast(msg, 'error');
        return;
      }
      const freshBook = useAppStore.getState().getBookById(book.id);
      const freshChapter = freshBook?.chapters.find(
        (chapter) => chapter.chapterIndex === target && chapter.cards.length > 0
      );
      if (freshChapter) {
        setTocOpen(false);
        handleNavigateToSection({
          card: freshChapter.cards[0]!,
          chapter: freshChapter,
          globalIndex: 0,
          indexInChapter: 0,
        });
      } else {
        showToast(res.message || `第 ${target} 章暂未加载成功，请稍后重试。`, 'info');
      }
    } finally {
      setOpeningWebnovelChapterIndex(null);
    }
  };

  const openBookSearch = () => {
    if (audiobookOpen) handleCloseAudiobook();
    setTypographyOpen(false);
    setBubbleParaIdx(null);
    setBubbleSelectedText(null);
    setSearchOpen(true);
  };

  const locatePassage = (
    cardId: string,
    index: number,
    query: string,
    meta: {
      hits: readonly BookSearchHitRef[];
      hitIndex: number;
      scope: BookSearchScope;
    }
  ) => {
    const section = flatSections.find(entry => entry.card.id === cardId);
    setSearchOpen(false);
    if (!section || !book) {
      showToast('本书已更新，请重新搜索。', 'warning');
      return;
    }
    handleNavigateToSection(section);
    following.restore();
    setSearchHit({
      bookId: book.id,
      cardId,
      index,
      query,
      hits: meta.hits,
      hitIndex: meta.hitIndex,
      scope: meta.scope,
    });
  };

  const stepSearchHit = (delta: -1 | 1) => {
    if (!book || !activeBookSearch || activeBookSearch.hits.length === 0) return;
    const total = activeBookSearch.hits.length;
    const nextIdx = (activeBookSearch.hitIndex + delta + total) % total;
    const targetHit = activeBookSearch.hits[nextIdx];
    if (!targetHit) return;
    const section = flatSections.find((entry) => entry.card.id === targetHit.cardId);
    if (!section) {
      showToast('本书已更新，请重新搜索。', 'warning');
      return;
    }
    if (section.card.id !== activeCard?.id) {
      handleNavigateToSection(section);
    }
    following.restore();
    setSearchHit({
      ...activeBookSearch,
      cardId: targetHit.cardId,
      index: targetHit.index,
      hitIndex: nextIdx,
    });
  };

  const handleMarkCurrentSectionRead = async () => {
    if (!book || !activeCard || markingSectionRead) return;
    if (isActiveCardCompleted) {
      showToast('本节已标记为已读', 'info');
      return;
    }
    setMarkingSectionRead(true);
    try {
      await markBookCardRead(book.id, activeCard.id);
      showToast('已标记本节已读', 'success');
    } finally {
      setMarkingSectionRead(false);
    }
  };

  const handleToggleBookmark = async () => {
    if (!book || !activeCard) return;
    if (!reduceMotion) {
      bookmarkScaleAnim.setValue(1);
      Animated.sequence([
        Animated.timing(bookmarkScaleAnim, {
          toValue: 1.26,
          duration: 110,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.spring(bookmarkScaleAnim, {
          toValue: 1,
          friction: 5,
          tension: 160,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start();
    }
    const nowBookmarked = await toggleBookCardBookmark(book.id, activeCard.id).catch(() => null);
    if (nowBookmarked === null) return;
    showToast(nowBookmarked ? '已添加本节书签' : '已取消本节书签', 'info');
  };

  const handleToggleAudiobook = () => {
    if (audiobookOpen) {
      handleCloseAudiobook();
      return;
    }
    if (readableParagraphs.length === 0) {
      showToast('当前节暂无可朗读的正文内容', 'warning');
      return;
    }
    setTypographyOpen(false);
    setReadOptionsMessage('');
    setReadOptionsResumeIndex(null);
    setReadOptions(true);
  };

  const openNarrationSetup = () => {
    setReadOptions(false);
    setReadOptionsMessage('');
    setReadOptionsResumeIndex(null);
    const endpoint = useAppStore.getState().voiceEndpoint;
    if ((Platform.OS === 'web' || Platform.OS === 'android') && !endpoint) {
      router.push({ pathname: '/settings', params: { section: 'voice' } });
      return;
    }
    setConnectForReading(true);
  };

  const startListening = (
    kind: 'online' | 'device',
    index: number,
    options?: {
      engine?: BookNarrationEngine;
      scope?: BookNarrationScope;
    }
  ) => {
    if (!activeCard || !readerFocusedRef.current) return;
    const isOnline = kind === 'online';
    const state = useAppStore.getState();
    const endpoint = isOnline ? state.voiceEndpoint : null;
    const usesOpenAI = endpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID;
    const chosenEngine: BookNarrationEngine =
      options?.engine ?? preferredNarrationEngine;
    const chosenScope: BookNarrationScope =
      isOnline ? (options?.scope ?? preferredNarrationScope) : 'paragraph';
    const channel = state.voicePreferences.channel ?? 'auto';
    if (isOnline) {
      if (!canSendReadingSection()) {
        showToast(NARRATION_PRIVATE, 'warning');
        return;
      }
      const ready = endpoint && state.hasVoiceApiKey && (
        usesOpenAI
          ? (Platform.OS === 'web' || Platform.OS === 'android') &&
            (channel === 'auto' || channel === OPENAI_REALTIME_TRANSPORT) &&
            !openAIRealtimeEndpointIssue(endpoint)
          : chosenEngine === 'live_realtime'
            ? !liveDestination(endpoint.baseUrl, endpoint.wsBaseUrl).issue
            : isGoogleVoiceEndpoint(endpoint)
      );
      if (!ready) {
        showToast('语音服务设置已变化，请重新选择朗读方式。', 'warning');
        return;
      }
      primeNarrationAudio();
    }
    const batches = isOnline && chosenScope === 'chapter'
      ? buildChapterNarrationBatches(
          readableParagraphs,
          index,
          chosenEngine === 'live_realtime' ? 1200 : CHAPTER_NARRATION_MAX_CHARS
        )
      : null;

    setReadOptions(false);
    setReadOptionsMessage('');
    setReadOptionsResumeIndex(null);
    setAudiobookCompleted(false);
    setWebSpeakingOffPage(false);
    setSearchHit(null);
    following.manualCard.current = undefined;
    ttsControllerRef.current?.dispose();
    const isStillAuthorized = () => {
      const current = useAppStore.getState();
      return current.hasVoiceApiKey && current.voiceEndpoint?.id === endpoint?.id &&
        current.voiceEndpoint?.updatedAt === endpoint?.updatedAt &&
        (current.voicePreferences.channel ?? 'auto') === channel &&
        canSendReadingSection();
    };
    const beforeSend = async () => isStillAuthorized() && await beforeSendOnline() && isStillAuthorized();
    onlineNarrationGuardRef.current = isOnline ? isStillAuthorized : null;
    onlineCardRef.current = isOnline ? activeCard.id : null;
    narrationSessionRef.current = endpoint
      ? { providerId: endpoint.providerId, engine: chosenEngine, scope: chosenScope }
      : null;
    chapterBatchesRef.current = batches && batches.length > 0 ? batches : null;
    activeChapterBatchIndexRef.current = 0;
    lastReportedChapterParaRef.current = -1;
    const handleChapterPlaybackProgress = (info: {
      playedSec: number;
      receivedSec: number;
      streamDone: boolean;
    }) => {
      // 若已切节或朗读已关闭，忽略旧流的延迟进度回调
      if (
        onlineCardRef.current !== activeCard.id ||
        latestPositionContextRef.current?.cardId !== activeCard.id
      ) {
        return;
      }
      const activeBatches = chapterBatchesRef.current;
      if (!activeBatches || activeBatches.length === 0) return;
      const curBatch = activeBatches[activeChapterBatchIndexRef.current];
      if (!curBatch) return;
      const nextPara = resolveChapterBatchParagraphIndex(
        curBatch,
        info.playedSec,
        info.receivedSec,
        info.streamDone
      );
      if (nextPara === lastReportedChapterParaRef.current) return;
      lastReportedChapterParaRef.current = nextPara;
      audiobookParagraphIndexRef.current = nextPara;
      setAudiobookParagraphIndex(nextPara);
      const ctx = latestPositionContextRef.current;
      if (ctx && ctx.cardId === activeCard.id) {
        void ctx.saveBookReadingPosition({
          ...ctx,
          listeningParagraph: nextPara,
        });
      }
    };
    const approvedFetch: typeof fetch = async (input, init) => {
      if (!(await beforeSend())) throw new Error(NARRATION_PRIVATE);
      return fetch(input, init);
    };
    const online = endpoint
      ? usesOpenAI
        ? chosenEngine === 'live_realtime'
          ? createOpenAILiveBookReader({
              access: getAppRuntime(),
              expectedEndpointId: endpoint.id,
              mode: chosenScope,
              beforeSend,
              onBuffering: setBuffering,
              onPlaybackProgress:
                chosenScope === 'chapter' ? handleChapterPlaybackProgress : undefined,
            })
          : createOpenAIStreamBookReader({
              access: getAppRuntime(),
              expectedEndpointId: endpoint.id,
              mode: chosenScope,
              beforeSend,
              onBuffering: setBuffering,
              onPlaybackProgress:
                chosenScope === 'chapter' ? handleChapterPlaybackProgress : undefined,
            })
        : chosenEngine === 'live_realtime'
          ? createLiveBookReader({
              access: getAppRuntime(),
              voice: voiceName,
              mode: chosenScope,
              expectedEndpointId: endpoint.id,
              beforeSend,
              onBuffering: setBuffering,
              onPlaybackProgress:
                chosenScope === 'chapter' ? handleChapterPlaybackProgress : undefined,
            })
          : createGoogleReader({
              voice: voiceName,
              mode: chosenScope,
              request: (part) => requestNarration(getAppRuntime(), part, approvedFetch),
              stream: (part, onChunk, streamOpts) =>
                streamNarration(getAppRuntime(), part, onChunk, approvedFetch, streamOpts),
              onBuffering: setBuffering,
              onPlaybackProgress:
                chosenScope === 'chapter' ? handleChapterPlaybackProgress : undefined,
            })
      : undefined;
    ttsControllerRef.current = createBookReaderTtsController({ backend: online });
    setAudiobookOpen(true);
    setAudiobookSleepOption(null);
    sleepOptionRef.current = null;
    setAudiobookParagraphIndex(index);
    startSpeakingFromIndex(
      readableParagraphs,
      chapterBatchesRef.current ? 0 : index,
      audiobookRate,
      {
        chapterBatches: chapterBatchesRef.current,
      }
    );
  };
  startDeviceNarrationRef.current = index => startListening('device', index);
  const startListeningRef = useRef(startListening);
  startListeningRef.current = startListening;

  // 用户在「本节已读完」点击「读下一节」并完成切节后，按用户刚才的选择在已授权章节启动续播
  useEffect(() => {
    const pending = pendingNextSectionStartRef.current;
    if (!pending || !activeCard || activeCard.id !== pending.cardId) return;
    if (readableParagraphs.length === 0) return;
    pendingNextSectionStartRef.current = null;
    startListeningRef.current(pending.kind, 0, {
      engine: pending.engine,
      scope: pending.scope,
    });
  }, [activeCard?.id, readableParagraphs.length]);

  const handleContinueNextSectionFromAudiobook = () => {
    const upcoming = nextSectionRef.current;
    if (!upcoming || !book) return;
    const wasOnline = Boolean(onlineCardRef.current);
    const prevEngine = narrationSessionRef.current?.engine;
    const prevScope = narrationSessionRef.current?.scope;
    const nextIsLocalOnly =
      book.privacyScope === 'all_local' || upcoming.card.localOnly === true;

    handleNavigateToSection(upcoming, { markPreviousRead: true });
    if (wasOnline && nextIsLocalOnly) {
      // 下一节为仅本机保护时绝不越权发送在线请求，自动弹出朗读面板由用户确认
      setReadOptionsMessage('');
      setReadOptionsResumeIndex(0);
      setReadOptions(true);
      return;
    }
    if (wasOnline) {
      primeNarrationAudio();
      pendingNextSectionStartRef.current = {
        cardId: upcoming.card.id,
        kind: 'online',
        engine: prevEngine,
        scope: prevScope,
      };
      return;
    }
    pendingNextSectionStartRef.current = {
      cardId: upcoming.card.id,
      kind: 'device',
    };
  };

  const handleLocateSpeakingParagraphWeb = useCallback(() => {
    setWebSpeakingOffPage(false);
    setLocateSpeakingNonce((n) => n + 1);
  }, []);

  const handleUnlockSectionForReading = async (): Promise<boolean> => {
    if (!activeCard || togglingLocalOnly) return false;
    setTogglingLocalOnly(true);
    try {
      await setKnowledgeLocalOnly(activeCard.id, false);
      setUnlockSectionId(null);
      return true;
    } catch {
      showToast('本节的权限没有更新，请稍后再试。', 'error');
      return false;
    } finally {
      setTogglingLocalOnly(false);
    }
  };

  const handleUnlockBookForReading = async (): Promise<boolean> => {
    if (!book || togglingLocalOnly) return false;
    setTogglingLocalOnly(true);
    try {
      await setBookLocalOnly(book.id, false);
      setUnlockSectionId(null);
      showToast('已允许本书使用在线 AI 朗读', 'success');
      return true;
    } catch {
      showToast('本书的权限没有更新，请稍后再试。', 'error');
      return false;
    } finally {
      setTogglingLocalOnly(false);
    }
  };

  const handleAudiobookTogglePlay = () => {
    const ctrl = ttsControllerRef.current;
    if (!ctrl || readableParagraphs.length === 0) return;
    if (onlineNarrationGuardRef.current?.() === false) {
      handleCloseAudiobook();
      return;
    }
    if (audiobookState === 'playing') {
      ctrl.pause();
    } else if (audiobookState === 'paused') {
      if (onlineCardRef.current) primeNarrationAudio();
      ctrl.resume();
    } else {
      if (onlineCardRef.current) primeNarrationAudio();
      const targetStart = audiobookCompleted ? 0 : audiobookParagraphIndex;
      setAudiobookCompleted(false);
      if (chapterBatchesRef.current) {
        handleAudiobookJumpToParagraph(targetStart);
        return;
      }
      setAudiobookParagraphIndex(targetStart);
      startSpeakingFromIndex(readableParagraphs, targetStart, audiobookRate, {
        chapterBatches: null,
      });
    }
  };

  const handleAudiobookCycleRate = () => {
    hasManualAudiobookRateOverrideRef.current = true;
    const idx = RATE_CYCLE.indexOf(audiobookRate);
    const nextRate = RATE_CYCLE[(idx + 1) % RATE_CYCLE.length] ?? 1;
    setAudiobookRate(nextRate);
    ttsControllerRef.current?.setRate(nextRate);
  };

  const handleAudiobookCycleSleep = () => {
    const idx = SLEEP_CYCLE.indexOf(audiobookSleepOption);
    const nextOption = SLEEP_CYCLE[(idx + 1) % SLEEP_CYCLE.length] ?? null;
    setAudiobookSleepOption(nextOption);
    ttsControllerRef.current?.setSleepTimer(nextOption);
    if (typeof nextOption === 'number') {
      setRemainingSleepMinutes(nextOption);
    } else {
      setRemainingSleepMinutes(null);
    }
  };

  const handleAudiobookStepParagraph = (delta: -1 | 1) => {
    if (readableParagraphs.length === 0) return;
    const nextIdx = Math.max(
      0,
      Math.min(readableParagraphs.length - 1, audiobookParagraphIndex + delta)
    );
    if (nextIdx === audiobookParagraphIndex && audiobookState === 'playing') {
      return;
    }
    if (chapterBatchesRef.current) {
      handleAudiobookJumpToParagraph(nextIdx);
      return;
    }
    if (onlineCardRef.current) {
      primeNarrationAudio();
    }
    setAudiobookCompleted(false);
    following.restore();
    setAudiobookParagraphIndex(nextIdx);
    startSpeakingFromIndex(readableParagraphs, nextIdx, audiobookRate, {
      chapterBatches: null,
    });
  };

  const handleAudiobookJumpToParagraph = (targetIndex: number) => {
    if (!audiobookOpen || readableParagraphs.length === 0) return;
    const nextIdx = Math.max(
      0,
      Math.min(readableParagraphs.length - 1, Math.floor(targetIndex))
    );
    if (nextIdx === audiobookParagraphIndex && audiobookState === 'playing') {
      return;
    }
    if (onlineCardRef.current) {
      primeNarrationAudio();
    }
    following.restore();
    setAudiobookParagraphIndex(nextIdx);
    if (chapterBatchesRef.current) {
      const nextBatches = buildChapterNarrationBatches(
        readableParagraphs,
        nextIdx,
        narrationSessionRef.current?.engine === 'tts_stream' ? CHAPTER_NARRATION_MAX_CHARS : 1200
      );
      chapterBatchesRef.current = nextBatches.length > 0 ? nextBatches : null;
      activeChapterBatchIndexRef.current = 0;
      startSpeakingFromIndex(readableParagraphs, 0, audiobookRate, {
        chapterBatches: chapterBatchesRef.current,
      });
      return;
    }
    startSpeakingFromIndex(readableParagraphs, nextIdx, audiobookRate, {
      chapterBatches: null,
    });
  };

  // ---- 划词 / 选段问 AI 逻辑（严格锁定不可变 askAiSource，零漂移零越权） ----
  const runAskAboutPassage = useCallback(
    async (
      passage: string,
      action: ReaderAskAction,
      source: AskAiPassageSource,
      customQuestion?: string
    ) => {
      const cleanPassage = passage.trim();
      if (!cleanPassage) return;

      askAiAbortRef.current?.abort();
      const controller = new AbortController();
      askAiAbortRef.current = controller;

      setAskAiSource(source);
      setAskAiVisible(true);
      setAskAiPassage(cleanPassage);
      setAskAiAction(action);
      setAskAiAnswer(null);
      setAskAiUsedOnline(false);
      setAskAiCrossMatches([]);
      setAskAiLoading(true);
      setAskAiError(null);

      try {
        const result = await askAboutBookPassage({
          passage: cleanPassage,
          action,
          bookId: source.bookId,
          bookTitle: source.bookTitle,
          chapterTitle: source.chapterTitle,
          cardId: source.cardId,
          localOnly: source.localOnly,
          confirmedService: activeText && canRefine
            ? { id: activeText.id, baseUrl: activeText.baseUrl, model: activeText.model } : undefined,
          ...(customQuestion?.trim()
            ? { customQuestion: customQuestion.trim() }
            : {}),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setAskAiAnswer(result.answer);
        setAskAiUsedOnline(result.usedOnlineModel);
        setAskAiCrossMatches(result.crossBookMatches);
      } catch (err) {
        if (controller.signal.aborted) return;
        setAskAiError(
          err instanceof Error ? err.message : '提问失败，请稍后重试'
        );
      } finally {
        if (!controller.signal.aborted) {
          setAskAiLoading(false);
        }
      }
    },
    [askAboutBookPassage, activeText, canRefine]
  );

  const openAskAiForCurrentCard = (
    passage: string,
    paraIdx: number | null
  ) => {
    if (!book || !activeCard || !activeChapter) return;
    const cleanPassage = passage.trim();
    if (!cleanPassage) return;

    // 1. 立即暂停正在进行的 AI 听书朗读，避免弹窗后面静默跨节
    if (
      audiobookState === 'playing' ||
      ttsControllerRef.current?.getSnapshot().state === 'playing'
    ) {
      ttsControllerRef.current?.pause();
    }

    // 2. 立即冻结当前卡不可变来源快照
    const frozenSource: AskAiPassageSource = {
      cardId: activeCard.id,
      bookId: book.id,
      bookTitle: book.title,
      chapterId: activeChapter.chapterId,
      chapterIndex: activeChapter.chapterIndex,
      chapterTitle: activeChapter.chapterTitle,
      localOnly: activeCard.localOnly === true,
    };

    setAskAiSelectedParaIdx(paraIdx);
    setAskAiAnswer(null);
    setAskAiCrossMatches([]);
    setAskAiSource(frozenSource);
    setAskAiPassage(cleanPassage);
    setAskAiAction('explain');
    setAskAiUsedOnline(false);
    setAskAiLoading(false);
    setAskAiError(null);
    setAskAiVisible(true);
  };

  const handleSelectPaperTheme = (nextTheme: ReaderPaperTheme) => {
    if (nextTheme === 'night') {
      setSepiaMode(false);
      if (!readerNightMode) {
        void toggleReaderNightMode();
      }
      return;
    }
    setSepiaMode(nextTheme === 'sepia');
    if (readerNightMode) {
      void toggleReaderNightMode();
    }
  };

  const clearParagraphBubble = useCallback((clearDomSelection = false) => {
    setBubbleParaIdx(null);
    setBubbleSelectedText(null);
    setBubbleLeftOffset(null);
    if (clearDomSelection && Platform.OS === 'web') {
      try {
        (globalThis as { window?: Window }).window
          ?.getSelection?.()
          ?.removeAllRanges();
      } catch {
        // ignore selection clearing errors
      }
    }
  }, []);

  const handleSelectParagraphForAi = (passage: string, paraIdx: number) => {
    setTypographyOpen(false);
    setBubbleParaIdx(paraIdx);
    setBubbleSelectedText(passage);
  };

  const handleNativeParagraphTap = () => {
    if (bubbleParaIdx !== null) {
      clearParagraphBubble();
      return;
    }
    if (typographyOpen) {
      setTypographyOpen(false);
      return;
    }
    if (!immersiveMode) {
      lastNativeParaTapTsRef.current = 0;
      setImmersiveMode(true);
      return;
    }
    const now = Date.now();
    if (now - lastNativeParaTapTsRef.current <= 320) {
      lastNativeParaTapTsRef.current = 0;
      setImmersiveMode(false);
    } else {
      lastNativeParaTapTsRef.current = now;
    }
  };

  // 原生 ScrollView 阅读区才需要挂载旧版 DOM 划选监听；Web 端已由 WeReadFoliateReader 接管
  useEffect(() => {
    if (Platform.OS === 'web' || !hasRawSourceText || askAiVisible) return;
    const doc = (globalThis as { document?: Document }).document;
    const win = (globalThis as { window?: Window }).window;
    if (!doc || !win) return;

    let releaseTimer: ReturnType<typeof setTimeout> | null = null;
    let pointerDown: {
      x: number;
      y: number;
      inArticle: boolean;
      hadSelectionOrBubble: boolean;
    } | null = null;

    const findParaEl = (node: Node | null): HTMLElement | null => {
      if (!node) return null;
      const el =
        node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
      return el?.closest?.('[data-reader-para-idx]') ?? null;
    };

    const isInsideInteractive = (target: HTMLElement | null): boolean =>
      Boolean(
        target?.closest?.(
          '[data-reader-bubble="1"], button, a, input, textarea, [role="button"]'
        )
      );

    const syncSelectionFromDom = () => {
      if (Date.now() < suppressSelectionUntilRef.current) return;
      const sel = win.getSelection?.();
      if (!sel || sel.isCollapsed) {
        setBubbleParaIdx(null);
        setBubbleSelectedText(null);
        setBubbleLeftOffset(null);
        return;
      }
      const selectedText = sel.toString().replace(/\s+/g, ' ').trim();
      if (selectedText.length < 2) {
        setBubbleParaIdx(null);
        setBubbleSelectedText(null);
        setBubbleLeftOffset(null);
        return;
      }
      const focusEl = findParaEl(sel.focusNode);
      const anchorEl = findParaEl(sel.anchorNode);
      if (!focusEl && !anchorEl) {
        setBubbleParaIdx(null);
        setBubbleSelectedText(null);
        setBubbleLeftOffset(null);
        return;
      }
      const fIdx = focusEl
        ? Number(focusEl.getAttribute('data-reader-para-idx'))
        : -1;
      const aIdx = anchorEl
        ? Number(anchorEl.getAttribute('data-reader-para-idx'))
        : -1;
      const targetIdx = Math.max(
        Number.isFinite(fIdx) ? fIdx : -1,
        Number.isFinite(aIdx) ? aIdx : -1
      );
      if (targetIdx < 0) return;
      let nextLeftOffset: number | null = null;
      try {
        const targetParaEl =
          (focusEl && fIdx === targetIdx ? focusEl : anchorEl) ?? focusEl ?? anchorEl;
        if (targetParaEl && sel.rangeCount > 0) {
          const rangeRect = sel.getRangeAt(0).getBoundingClientRect();
          const paraRect = targetParaEl.getBoundingClientRect();
          if (rangeRect.width > 0 && paraRect.width > 0) {
            const bubbleEstWidth = 224;
            const centerX =
              rangeRect.left + rangeRect.width / 2 - paraRect.left - bubbleEstWidth / 2;
            const maxLeft = Math.max(0, paraRect.width - bubbleEstWidth);
            nextLeftOffset = Math.round(Math.max(0, Math.min(maxLeft, centerX)));
          }
        }
      } catch {
        nextLeftOffset = null;
      }
      setTypographyOpen(false);
      setBubbleParaIdx(targetIdx);
      setBubbleSelectedText(selectedText);
      setBubbleLeftOffset(nextLeftOffset);
    };

    const scheduleSync = () => {
      if (Date.now() < suppressSelectionUntilRef.current) return;
      if (releaseTimer) clearTimeout(releaseTimer);
      releaseTimer = setTimeout(syncSelectionFromDom, 24);
    };

    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      // 点击气泡按钮时阻止浏览器清掉当前划选文本，保证 onPress 稳定触发
      if (target?.closest?.('[data-reader-bubble="1"]')) {
        event.preventDefault();
        pointerDown = null;
        return;
      }
      const inArticle =
        Boolean(target?.closest?.('[data-reader-article="1"]')) &&
        !isInsideInteractive(target);
      const sel = win.getSelection?.();
      const hasDomSel = Boolean(
        sel && !sel.isCollapsed && sel.toString().trim().length > 0
      );
      pointerDown = {
        x: event.clientX,
        y: event.clientY,
        inArticle,
        hadSelectionOrBubble: hasDomSel || bubbleParaIdxRef.current !== null,
      };
    };

    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const down = pointerDown;
      pointerDown = null;
      if (!down || !down.inArticle || isInsideInteractive(target)) return;
      if (event.detail >= 2) return;
      const moved = Math.hypot(event.clientX - down.x, event.clientY - down.y);
      if (moved > 5) return;
      const sel = win.getSelection?.();
      const hasDomSel = Boolean(
        sel && !sel.isCollapsed && sel.toString().trim().length > 0
      );
      if (hasDomSel || down.hadSelectionOrBubble) return;
      if (typographyOpenRef.current) {
        setTypographyOpen(false);
        return;
      }
      if (!immersiveModeRef.current) {
        setImmersiveMode(true);
      }
    };

    const onDblClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        !target?.closest?.('[data-reader-article="1"]') ||
        isInsideInteractive(target)
      ) {
        return;
      }
      if (!immersiveModeRef.current) return;
      if (releaseTimer) {
        clearTimeout(releaseTimer);
        releaseTimer = null;
      }
      suppressSelectionUntilRef.current = Date.now() + 400;
      clearParagraphBubble(true);
      setImmersiveMode(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && immersiveModeRef.current) {
        setImmersiveMode(false);
      }
    };

    const onSelectionChange = () => {
      if (Date.now() < suppressSelectionUntilRef.current) return;
      const sel = win.getSelection?.();
      if (!sel || sel.isCollapsed || sel.toString().trim().length < 2) {
        setBubbleParaIdx(null);
        setBubbleSelectedText(null);
        setBubbleLeftOffset(null);
      }
    };

    doc.addEventListener('mousedown', onMouseDown);
    doc.addEventListener('mouseup', scheduleSync);
    doc.addEventListener('click', onClick);
    doc.addEventListener('dblclick', onDblClick);
    doc.addEventListener('keydown', onKeyDown);
    doc.addEventListener('touchend', scheduleSync);
    doc.addEventListener('keyup', scheduleSync);
    doc.addEventListener('selectionchange', onSelectionChange);
    return () => {
      if (releaseTimer) clearTimeout(releaseTimer);
      doc.removeEventListener('mousedown', onMouseDown);
      doc.removeEventListener('mouseup', scheduleSync);
      doc.removeEventListener('click', onClick);
      doc.removeEventListener('dblclick', onDblClick);
      doc.removeEventListener('keydown', onKeyDown);
      doc.removeEventListener('touchend', scheduleSync);
      doc.removeEventListener('keyup', scheduleSync);
      doc.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [hasRawSourceText, askAiVisible, activeCard?.id, clearParagraphBubble]);

  const handleQuickSaveParagraphNote = async (passage: string) => {
    if (!book || !activeCard || !activeChapter) return;
    const clean = passage.trim();
    if (!clean) return;
    clearParagraphBubble(true);
    try {
      await addReadingNote({
        bookId: book.id,
        bookTitle: book.title,
        chapterIndex: activeChapter.chapterIndex,
        chapterTitle: activeChapter.chapterTitle,
        cardId: activeCard.id,
        passage: clean,
        note: '原文划选摘录',
      });
      showToast('已保存选中内容到读书笔记', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '保存读书笔记失败',
        'error'
      );
    }
  };

  const handleCloseAskAi = () => {
    askAiAbortRef.current?.abort();
    setAskAiVisible(false);
    setAskAiLoading(false);
    setAskAiSelectedParaIdx(null);
    setAskAiSource(null);
    clearParagraphBubble(true);
  };

  const handleSaveHighlightAsNote = async (passage: string, note: string) => {
    // 严格读取冻结来源 askAiSource，绝不读取可能已漂移的 activeCard
    if (!askAiSource) return false;
    const resolvedNote = note.trim() || '原文重点摘录';
    try {
      await addReadingNote({
        bookId: askAiSource.bookId,
        bookTitle: askAiSource.bookTitle,
        chapterIndex: askAiSource.chapterIndex,
        chapterTitle: askAiSource.chapterTitle,
        cardId: askAiSource.cardId,
        passage,
        note: resolvedNote,
      });
      return true;
    } catch {
      return false;
    }
  };

  const handlePracticeSection = async (
    overridePassage?: string,
    sourceOverride?: AskAiPassageSource,
    paragraph?: { index: number; recite?: boolean }
  ) => {
    const resolvedSource: AskAiPassageSource | null =
      sourceOverride ??
      (book && activeCard && activeChapter
        ? {
            cardId: activeCard.id,
            bookId: book.id,
            bookTitle: book.title,
            chapterId: activeChapter.chapterId,
            chapterIndex: activeChapter.chapterIndex,
            chapterTitle: activeChapter.chapterTitle,
            localOnly: activeCard.localOnly === true,
          }
        : null);
    if (!resolvedSource) return;

    const capturedParaIdx = paragraph?.index ?? askAiSelectedParaIdx;
    ttsControllerRef.current?.stop();
    askAiAbortRef.current?.abort();
    setAskAiVisible(false);
    setAskAiSource(null);
    setVoiceMode('doc_quiz');
    selectKnowledge(resolvedSource.cardId);

    const cleanPassage = overridePassage?.trim() ?? '';
    const boundPassage = cleanPassage
      ? {
          passage: cleanPassage,
          bookId: resolvedSource.bookId,
          bookTitle: resolvedSource.bookTitle,
          chapterId: resolvedSource.chapterId,
          chapterTitle: resolvedSource.chapterTitle,
          cardId: resolvedSource.cardId,
          paragraphIndex: capturedParaIdx,
          localOnly: resolvedSource.localOnly,
        }
      : null;

    // 原子锁定「仅用本节 section_only」并同步绑定/清空内存选段（严禁拼入 URL）
    try {
      await selectDialogueBookTarget(
        {
          bookId: resolvedSource.bookId,
          bookTitle: resolvedSource.bookTitle,
          chapterId: resolvedSource.chapterId,
          chapterTitle: resolvedSource.chapterTitle,
          cardId: resolvedSource.cardId,
        },
        'section_only',
        {
          boundPassage,
          ...(boundPassage ? {
            preferredScenario: pickReadingExercise(paragraph?.recite ? 'recite' : 'recall', activeCard?.dimension ?? 'expression',
              useAppStore.getState().recentDialogueScenarioIds),
          } : {}),
        }
      );
    } catch {
      showToast('无法打开这段练习，请重新选择书中段落。', 'error');
      return;
    }

    router.dismissTo({
      pathname: '/(tabs)',
      params: {
        channel: 'voice',
        ...(cleanPassage ? { fromPassage: '1' } : {}),
        fresh: String(Date.now()),
      },
    } as unknown as Href);
  };

  const handleOpenQuizForSection = () => {
    if (!book || !activeCard) return;
    ttsControllerRef.current?.stop();
    selectKnowledge(activeCard.id);
    router.push({
      pathname: '/quiz',
      params: { kbId: activeCard.id },
    } as unknown as Href);
  };

  const handleOpenCrossBookMatch = (targetBookId: string, targetCardId: string) => {
    askAiAbortRef.current?.abort();
    setAskAiVisible(false);
    setAskAiSource(null);
    ttsControllerRef.current?.stop();
    router.push(
      `/book/${encodeURIComponent(targetBookId)}?cardId=${encodeURIComponent(targetCardId)}` as Href
    );
  };

  const handleToggleSectionLocalOnly = async () => {
    if (!activeCard || togglingLocalOnly) return;
    setTogglingLocalOnly(true);
    try {
      const nextValue = !activeCard.localOnly;
      if (nextValue) {
        distillAbortRef.current?.abort();
        handleCloseAudiobook();
      }
      await setKnowledgeLocalOnly(activeCard.id, nextValue);
      setUnlockSectionId(null);
    } catch {
      showToast('本节的权限没有更新，请稍后再试。', 'error');
    } finally {
      setTogglingLocalOnly(false);
    }
  };

  const unrefined = activeChapter?.cards.filter((c) => !c.localOnly && !c.aiRefinedAt) ?? [];
  const handleDistillCurrentChapter = async () => {
    if (!book || !activeChapter || distillingChapter || !activeCard || activeCard.localOnly ||
        !unrefined.length || !activeText || !canRefine || confirmRefineId !== activeCard.id) return;
    setConfirmRefineId(null);
    distillAbortRef.current?.abort();
    const controller = new AbortController();
    distillAbortRef.current = controller;
    setDistillingChapter(true);
    try {
      const res = await distillSingleChapter({
        bookId: book.id,
        chapterId: activeChapter.chapterId,
        cardIds: unrefined.map((c) => c.id),
        confirmedService: { id: activeText.id, baseUrl: activeText.baseUrl, model: activeText.model },
        signal: controller.signal,
      });
      if (!controller.signal.aborted && res.updatedItems.length > 0) {
        setDistilledPanelExpanded(true);
      }
    } catch {
      // 错误提示与取消由 Store 或下方处理
    } finally {
      if (distillAbortRef.current === controller) {
        setDistillingChapter(false);
        distillAbortRef.current = null;
      }
    }
  };

  const handleCancelDistillChapter = () => {
    distillAbortRef.current?.abort();
    setDistillingChapter(false);
    showToast('已取消本章 AI 精炼', 'info');
  };

  const handleSaveSectionNote = async () => {
    Keyboard.dismiss();
    if (!activeCard || savingNote) return;
    setSavingNote(true);
    try {
      await saveKnowledgeNote(activeCard.id, noteDraft);
      setNoteSavedHintVisible(true);
      if (noteSavedTimerRef.current) {
        clearTimeout(noteSavedTimerRef.current);
      }
      noteSavedTimerRef.current = setTimeout(() => {
        setNoteSavedHintVisible(false);
      }, 2200);
      showToast('本节批注已保存', 'success');
    } finally {
      setSavingNote(false);
    }
  };

  const handleMarkUnderstood = async () => {
    if (!activeCard || activeCard.mastery !== 'new' || markingUnderstood) return;
    setMarkingUnderstood(true);
    try {
      await markKnowledgeUnderstood(activeCard.id);
    } catch {
      showToast('复习计划未能更新，请稍后重试。', 'error');
    } finally {
      setMarkingUnderstood(false);
    }
  };

  const handleToggleImmersiveMode = () => {
    setTypographyOpen(false);
    setImmersiveMode((prev) => !prev);
  };

  const bookReadingNotes = useMemo(
    () => (book ? readingNotes.filter((n) => n.bookId === book.id) : []),
    [readingNotes, book]
  );

  const handleSyncSectionFromEngine = useCallback(
    (section: WeReadFlatSection, markPreviousCardId?: string | null) => {
      if (!book) return;
      // 若用户在朗读期间手动翻越到了别的章节，干净停止旧章节朗读，避免旧音频与新章节互相拉扯
      if (
        speakingCardRef.current &&
        speakingCardRef.current.cardId !== section.card.id
      ) {
        handleCloseAudiobook();
      }
      if (markPreviousCardId) {
        void markBookCardRead(book.id, markPreviousCardId);
      }
      setSelectedCardId(section.card.id);
      void saveBookReadingPosition({
        bookId: book.id,
        cardId: section.card.id,
        chapterIndex: section.chapter.chapterIndex,
        chapterTitle: section.chapter.chapterTitle,
        scrollOffset: 0,
        markRead: false,
      });
    },
    [book, handleCloseAudiobook, markBookCardRead, saveBookReadingPosition]
  );

  const handleSaveHighlightNoteFromEngine = useCallback(
    async (input: {
      cardId: string;
      passage: string;
      note: string;
    }): Promise<ReadingNoteItem | null> => {
      if (!book) return null;
      const sec = flatSections.find((s) => s.card.id === input.cardId);
      const chapter = sec?.chapter ?? activeChapter;
      if (!chapter) return null;
      try {
        return await addReadingNote({
          bookId: book.id,
          bookTitle: book.title,
          chapterIndex: chapter.chapterIndex,
          chapterTitle: chapter.chapterTitle,
          cardId: input.cardId,
          passage: input.passage,
          note: input.note,
        });
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '保存划线笔记失败',
          'error'
        );
        return null;
      }
    },
    [book, flatSections, activeChapter, addReadingNote, showToast]
  );

  const handleUpdateHighlightNoteFromEngine = useCallback(
    async (item: ReadingNoteItem, nextNote: string): Promise<void> => {
      const clean = nextNote.trim();
      if (!clean || clean === item.note) return;
      try {
        await editReadingNote(item.id, clean, item.note);
        showToast('想法已更新', 'success');
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '更新想法失败',
          'error'
        );
      }
    },
    [editReadingNote, showToast]
  );

  const handleDeleteHighlightNoteFromEngine = useCallback(
    async (item: ReadingNoteItem): Promise<void> => {
      try {
        await deleteReadingNote(item.id, item.note);
      } catch (err) {
        showToast(
          err instanceof Error ? err.message : '删除划线失败',
          'error'
        );
      }
    },
    [deleteReadingNote, showToast]
  );

  const readerFrosted = useMemo(
    () =>
      buildTintedFrostedTokens({
        paperBg: palette.canvasBg,
        isDark: paperTheme === 'night',
        accent: palette.accent,
        warm: palette.warm,
        ink: palette.textPrimary,
        inkMuted: palette.textMuted,
      }),
    [palette.canvasBg, paperTheme, palette.accent, palette.warm, palette.textPrimary, palette.textMuted]
  );

  const readerBlurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);

  // 沉浸式阅读状态栏控制：默认隐藏系统/模拟状态栏，轻点屏幕唤出菜单或弹出任意对话框时同步恢复
  const [readerHideStatusBarPref, setReaderHideStatusBarPref] = useState<boolean>(
    () => loadReaderVisualPrefs().hideStatusBar
  );
  const [readerChromeVisible, setReaderChromeVisible] = useState<boolean>(false);
  const handleReaderStatusBarChange = useCallback(
    (next: { hideStatusBar: boolean; chromeVisible: boolean }) => {
      setReaderHideStatusBarPref(next.hideStatusBar);
      setReaderChromeVisible(next.chromeVisible);
    },
    []
  );

  // 原生端隐藏状态栏时部分机型 safeInsets.top 会波动，按屏幕方向锁定最大稳定顶距防止正文重排跳动
  const stableSafeTopRef = useRef<{ orientKey: string; top: number }>({
    orientKey: '',
    top: 0,
  });
  const orientKey = `${Math.round(rawWindowWidth)}x${Math.round(rawWindowHeight)}`;
  if (stableSafeTopRef.current.orientKey !== orientKey) {
    stableSafeTopRef.current = { orientKey, top: safeInsets.top };
  } else if (safeInsets.top > stableSafeTopRef.current.top) {
    stableSafeTopRef.current.top = safeInsets.top;
  }
  const stableSafeTop =
    Platform.OS === 'web' ? safeInsets.top : stableSafeTopRef.current.top;

  const isBookComic = Boolean(book && isComicBook(book));
  const useUnifiedFoliateEarly = Platform.OS === 'web' || isDomWebViewAvailable();
  const useFramedWebMobileEarly =
    Platform.OS === 'web' && rawWindowWidth > MOBILE_WEB_FRAME_BREAKPOINT;
  const hostModalOpen = Boolean(
    readOptions ||
      connectForReading ||
      searchOpen ||
      askAiVisible ||
      unlockSectionId ||
      confirmRefineId ||
      editingNote
  );
  const readerStatusBarPolicy = resolveReaderImmersiveStatusBar({
    onBookRoute: Boolean(book && activeCard && activeChapter && useUnifiedFoliateEarly),
    isComic: isBookComic,
    hideStatusBarPref: readerHideStatusBarPref,
    chromeVisible: readerChromeVisible || hostModalOpen,
    systemSafeTop: stableSafeTop,
    isFramedWebMobile: useFramedWebMobileEarly,
    isNativeDevice: Platform.OS !== 'web',
  });

  useEffect(() => {
    if (!book || !activeCard || !activeChapter || isBookComic || !useUnifiedFoliateEarly) {
      resetReaderStatusBarState();
      return;
    }
    setReaderStatusBarState({
      active: true,
      hidden: readerStatusBarPolicy.hidden,
      hidePref: readerHideStatusBarPref,
    });
  }, [
    book,
    activeCard,
    activeChapter,
    isBookComic,
    useUnifiedFoliateEarly,
    readerStatusBarPolicy.hidden,
    readerHideStatusBarPref,
  ]);

  useEffect(() => () => resetReaderStatusBarState(), []);

  useEffect(() => {
    if (Platform.OS !== 'android' || !tocOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setTocOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [tocOpen]);

  // ---- 空状态 ----
  if (!book || !activeCard || !activeChapter) {
    const isBootingBook = loading || !initialized;
    return (
      <SafeAreaView
        edges={['top', 'left', 'right', 'bottom']}
        style={[styles.root, { backgroundColor: palette.canvasBg }]}
      >
        <View
          style={[
            styles.topBar,
            {
              backgroundColor: palette.canvasBg,
              borderBottomColor: palette.border,
            },
          ]}
        >
          <Pressable
            onPress={handleBack}
            accessibilityRole="button"
            accessibilityLabel="返回书架"
            style={styles.topIconBtn}
          >
            <BackIcon size={18} color={palette.textPrimary} />
          </Pressable>
          <Text
            style={[styles.topBookTitle, { color: palette.textPrimary }]}
            numberOfLines={1}
          >
            沉浸阅读
          </Text>
          <View style={styles.topBarSpacer} />
        </View>
        <View style={styles.emptyWrap}>
          {isBootingBook ? (
            <ActivityIndicator size="small" color={palette.accent} />
          ) : (
            <BookIcon size={32} color={palette.accent} />
          )}
          <Text style={[styles.emptyTitle, { color: palette.textPrimary }]}>
            {isBootingBook ? '正在翻开书页…' : '这本书已不在书架中'}
          </Text>
          <Text style={[styles.emptyDesc, { color: palette.textSecondary }]}>
            {isBootingBook
              ? '正在读取章节与阅读进度，请稍候片刻。'
              : '返回书架选择你想沉浸阅读的书籍。'}
          </Text>
          {!isBootingBook ? (
            <Pressable
              onPress={handleBack}
              style={[styles.emptyBackBtn, { backgroundColor: palette.accentSolid }]}
            >
              <Text style={styles.emptyBackBtnText}>返回书架</Text>
            </Pressable>
          ) : null}
        </View>
      </SafeAreaView>
    );
  }

  const bodyFontSize = Math.max(16, Math.min(30, readerFontSize));
  const bodyLineHeightRatio = resolveLineHeightRatio(readerLineHeight);
  const bodyLineHeight = Math.round(bodyFontSize * bodyLineHeightRatio);
  const bodyFontFamily = resolveReaderBodyFontFamily(readerFontFamily);
  const chapterKeyPassage =
    (hasRawSourceText
      ? displayRawParagraphs[0]?.text
      : activeCard.coreMechanism) ||
    activeCard.summary ||
    activeCard.title;
  const showDistillChapterAction = hasRawSourceText && !activeCard.aiRefinedAt;
  const refined = Boolean(activeCard.aiRefinedAt);
  // ---------------------------------------------------------------------------
  // 渲染：精炼知识卡片区块（内置书直接渲染，原书默认折叠于正文下方）
  // ---------------------------------------------------------------------------
  const renderCuratedKnowledgeBody = (asSupplemental: boolean) => {
    const paraFontStyle: TextStyle = {
      fontSize: asSupplemental ? Math.max(15, bodyFontSize - 1) : bodyFontSize,
      lineHeight: asSupplemental
        ? Math.round(Math.max(15, bodyFontSize - 1) * bodyLineHeightRatio)
        : bodyLineHeight,
      color: palette.textPrimary,
      ...(bodyFontFamily ? { fontFamily: bodyFontFamily } : {}),
    };

    // Imported paragraphs have an inline action bar. Guide cards open the
    // passage sheet directly, including supplemental cards without a raw index.
    const openGuide = (passage: string, index: number) => {
      setTypographyOpen(false);
      setBubbleParaIdx(null);
      openAskAiForCurrentCard(passage, asSupplemental ? null : index);
    };
    const summaryOffset = activeCard.title.trim() ? 1 : 0;
    const coreStartIdx = summaryOffset + (activeCard.summary.trim() ? 1 : 0);
    const lifeCaseIdx = coreStartIdx + curatedCoreParagraphs.length;
    const pitfallIdx = lifeCaseIdx + (activeCard.lifeCase?.trim() ? 1 : 0);
    const exampleIdx = pitfallIdx + (activeCard.commonPitfall.trim() ? 1 : 0);
    const mantraIdx = exampleIdx + (activeCard.exampleDialogue.trim() ? 1 : 0);
    const activeAt = (idx: number) => !asSupplemental && focusIndex === idx;
    const highlight = { backgroundColor: palette.speakingParaBg, borderLeftColor: palette.speakingParaBorder };

    return (
      <View style={styles.curatedStack}>
        {activeCard.summary?.trim() && !asSupplemental ? (
          <Pressable
            ref={activeAt(summaryOffset) ? following.target : undefined}
            accessibilityRole="button" accessibilityLabel="查看本节摘要，提问或存笔记"
            onPress={() => openGuide(activeCard.summary, summaryOffset)}
            style={[
              styles.leadBox,
              {
                backgroundColor: palette.surfaceSoft,
                borderLeftColor: palette.accent,
              },
              activeAt(summaryOffset) && {
                  backgroundColor: palette.speakingParaBg,
                  borderLeftColor: palette.speakingParaBorder,
                },
            ]}
          >
            <Text style={[styles.leadText, { color: palette.textSecondary }]}>
              {activeCard.summary}
            </Text>
          </Pressable>
        ) : null}

        {/* 核心原理 */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeaderRow}>
            <View
              style={[styles.sectionAccentBar, { backgroundColor: palette.warmSolid }]}
            />
            <Text style={[styles.sectionHeading, { color: palette.textPrimary }]}>
              核心原理
            </Text>
          </View>
          {curatedCoreParagraphs.map((para, idx) => {
            const ttsIdx = coreStartIdx + idx;
            const isSpeaking =
              activeAt(ttsIdx);
            const isSelected =
              askAiVisible && !hasRawSourceText && askAiSelectedParaIdx === ttsIdx;
            return (
              <Pressable
                key={`core-${activeCard.id}-${idx}`}
                ref={isSpeaking ? following.target : undefined}
                onPress={() => openGuide(para, ttsIdx)}
                accessibilityRole="button"
                accessibilityLabel={`轻点段落问 AI：${para.slice(0, 32)}`}
                style={[
                  styles.paragraphWrap,
                  isSpeaking && {
                    backgroundColor: palette.speakingParaBg,
                    borderLeftWidth: 3,
                    borderLeftColor: palette.speakingParaBorder,
                    paddingLeft: 12,
                  },
                  isSelected && {
                    backgroundColor: palette.activeParaBg,
                    borderLeftWidth: 3,
                    borderLeftColor: palette.activeParaBorder,
                    paddingLeft: 12,
                  },
                ]}
              >
                <Text style={[styles.paragraphText, paraFontStyle]}>
                  {para}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* 生活案例 */}
        {activeCard.lifeCase && activeCard.lifeCase.trim().length > 0 ? (
          <View style={styles.sectionBlock}>
            <View style={styles.sectionHeaderRow}>
              <View
                style={[styles.sectionAccentBar, { backgroundColor: palette.accent }]}
              />
              <Text style={[styles.sectionHeading, { color: palette.textPrimary }]}>
                生活案例
              </Text>
            </View>
            <Pressable
              ref={activeAt(lifeCaseIdx) ? following.target : undefined}
              accessibilityRole="button" accessibilityLabel="查看生活案例，提问或存笔记"
              onPress={() => openGuide(activeCard.lifeCase!, lifeCaseIdx)}
              style={[
                styles.lifeCaseBox,
                {
                  backgroundColor: palette.surfaceSoft,
                  borderColor: palette.border,
                },
                activeAt(lifeCaseIdx) && {
                    backgroundColor: palette.speakingParaBg,
                    borderColor: palette.speakingParaBorder,
                  },
              ]}
            >
              <Text style={[styles.paragraphText, paraFontStyle]}>
                {activeCard.lifeCase}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* 正反示范对比 */}
        <View style={styles.sectionBlock}>
          <View style={styles.sectionHeaderRow}>
            <View
              style={[styles.sectionAccentBar, { backgroundColor: palette.textPrimary }]}
            />
            <Text style={[styles.sectionHeading, { color: palette.textPrimary }]}>
              正反示范对比
            </Text>
          </View>
          <View
            style={[
              styles.contrastGrid,
              showSideBySideContrast && styles.contrastGridWide,
            ]}
          >
            <Pressable
              ref={activeCard.commonPitfall.trim() && activeAt(pitfallIdx) ? following.target : undefined}
              accessibilityRole="button" accessibilityLabel="查看常见踩坑，提问或存笔记"
              onPress={() => openGuide(activeCard.commonPitfall, pitfallIdx)}
              style={[
                styles.contrastCard,
                showSideBySideContrast && styles.contrastCardHalf,
                {
                  backgroundColor: palette.pitfallBg,
                  borderColor: palette.pitfallBorder,
                },
                !!activeCard.commonPitfall.trim() && activeAt(pitfallIdx) && highlight,
              ]}
            >
              <Text style={[styles.contrastTitle, { color: palette.pitfallTitle }]}>
                常见踩坑
              </Text>
              <Text style={[styles.contrastBody, { color: palette.pitfallText }]}>
                {activeCard.commonPitfall}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button" accessibilityLabel="查看表达示范，提问或存笔记"
              onPress={() => openGuide(activeCard.exampleDialogue, exampleIdx)}
              ref={activeCard.exampleDialogue.trim() && activeAt(exampleIdx) ? following.target : undefined}
              style={[
                styles.contrastCard,
                showSideBySideContrast && styles.contrastCardHalf,
                {
                  backgroundColor: palette.goodBg,
                  borderColor: palette.goodBorder,
                },
                !!activeCard.exampleDialogue.trim() && activeAt(exampleIdx) && highlight,
              ]}
            >
              <Text style={[styles.contrastTitle, { color: palette.goodTitle }]}>
                高情商示范
              </Text>
              <Text style={[styles.contrastBody, { color: palette.goodText }]}>
                {activeCard.exampleDialogue}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* 记忆口诀 */}
        <Pressable
          accessibilityRole="button" accessibilityLabel="查看记忆口诀，提问或存笔记"
          onPress={() => openGuide(activeCard.mantra, mantraIdx)}
          ref={activeAt(mantraIdx) ? following.target : undefined}
          style={[
            styles.mantraBox,
            {
              backgroundColor: palette.warmSoft,
              borderLeftColor: palette.warmSolid,
            },
            activeAt(mantraIdx) && highlight,
          ]}
        >
          <Text style={[styles.mantraEyebrow, { color: palette.warm }]}>
            记忆口诀
          </Text>
          <Text
            style={[
              styles.mantraText,
              {
                color: palette.textPrimary,
                fontSize: Math.min(22, bodyFontSize),
                lineHeight: Math.round(Math.min(22, bodyFontSize) * 1.55),
              },
            ]}
          >
            {activeCard.mantra}
          </Text>
        </Pressable>
      </View>
    );
  };

  const isWebPlatform = Platform.OS === 'web';
  const useUnifiedFoliateReader = isWebPlatform || isDomWebViewAvailable();
  const useFramedWebMobile =
    isWebPlatform && rawWindowWidth > MOBILE_WEB_FRAME_BREAKPOINT;
  const webTopSafePad = useFramedWebMobile ? 38 : 0;

  const chapterLine = formatChapterHeading(activeChapter);
  const playingChapter = narrationSessionRef.current?.scope === 'chapter';
  const audiobookSource = narrationLabel(narrationSessionRef.current, buffering);
  const audiobookTitle = buffering
    ? audiobookSource
    : `${audiobookSource} · ${activeCard.title}`;
  const titleMatchesChapter = normalizeHeadingForCompare(activeCard.title.split(/\s*·\s*第\s*\d+\s*\//)[0] ?? '')
    === normalizeHeadingForCompare(activeChapter.chapterTitle);
  const webSerifDataSet = Platform.OS === 'web' ? { dawnSerif: '1' } : undefined;
  const webScrollDataSet =
    Platform.OS === 'web' ? { readerScroll: '1' } : undefined;
  const titleSerifFont =
    Platform.OS === 'web' ? DAWN_SERIF_FONT_STACK : typography.fontFamily.serif;
  const dockBgColor = 'transparent';
  const webBlurStyle =
    Platform.OS === 'web'
      ? (getFrostedSurfaceStyle(readerFrosted, 'pill', true) as Record<
          string,
          unknown
        >)
      : null;
  const webDrawerBlurStyle =
    Platform.OS === 'web'
      ? (getFrostedSurfaceStyle(readerFrosted, 'drawer', true) as Record<
          string,
          unknown
        >)
      : null;
  const bubbleBgColor =
    paperTheme === 'night'
      ? '#263530'
      : paperTheme === 'sepia'
        ? '#2A2218'
        : '#1B2622';

  const renderTocChapterEntries = () =>
    webnovelTocEntries.map((entry) => {
      if (entry.kind === 'pending') {
        const isOpening = openingWebnovelChapterIndex === entry.index;
        const busy =
          openingWebnovelChapterIndex !== null ||
          Boolean(webnovelContinuationProp?.loading);
        return (
          <Pressable
            key={`toc-pending-${entry.index}`}
            disabled={busy}
            onPress={() => void handleOpenWebnovelChapter(entry.index)}
            accessibilityRole="button"
            accessibilityLabel={`第 ${entry.index} 章 ${entry.title}，未加载，点击加载`}
            style={({ pressed }) => [
              styles.tocRow,
              { opacity: busy ? 0.6 : pressed ? 0.78 : 0.9 },
            ]}
          >
            <Text style={[styles.tocRowNum, { color: palette.textMuted }]}>
              {String(entry.index).padStart(2, '0')}
            </Text>
            <View style={styles.tocRowCopy}>
              <View style={styles.tocRowTitleLine}>
                <Text
                  style={[
                    styles.tocRowTitle,
                    { color: palette.textSecondary, fontWeight: '500' },
                  ]}
                  numberOfLines={2}
                >
                  {entry.title}
                </Text>
              </View>
            </View>
            <View style={styles.tocRowRight}>
              <Text style={[styles.tocReadTag, { color: palette.textMuted }]}>
                {isOpening ? '加载中…' : '在线'}
              </Text>
            </View>
          </Pressable>
        );
      }

      const chapter = entry.chapter;
      return (
        <View
          key={chapter.chapterId}
          style={[
            styles.tocChapterGroup,
            { borderBottomColor: palette.divider },
          ]}
        >
          <View style={styles.tocChapterHead}>
            <Text
              style={[
                styles.tocChapterTitle,
                { color: palette.textPrimary, fontFamily: titleSerifFont },
              ]}
            >
              {formatChapterHeading(chapter)}
            </Text>
            <Text
              style={[styles.tocChapterMeta, { color: palette.textMuted }]}
            >
              已读 {chapter.readCardsCount}/{chapter.totalCount}
            </Text>
          </View>

          {chapter.cards.map((card, idx) => {
            const isCurrent = activeCard.id === card.id;
            const isBookmarked = bookmarkedCardIdSet.has(card.id);
            const isRead = completedCardIdSet.has(card.id);
            const targetSection = flatSections.find(
              (sec) => sec.card.id === card.id
            );

            return (
              <Pressable
                key={card.id}
                onPress={() => {
                  if (targetSection) {
                    handleNavigateToSection(targetSection);
                  }
                }}
                accessibilityRole="button"
                accessibilityState={{ selected: isCurrent }}
                style={({ pressed }) => [
                  styles.tocRow,
                  isCurrent && {
                    backgroundColor: palette.accentSoft,
                    borderColor: palette.accentBorder,
                    borderWidth: 1,
                  },
                  pressed && !isCurrent && {
                    backgroundColor: palette.surfaceSoft,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.tocRowNum,
                    {
                      color: isCurrent ? palette.accent : palette.textMuted,
                    },
                  ]}
                >
                  {String(idx + 1).padStart(2, '0')}
                </Text>

                <View style={styles.tocRowCopy}>
                  <View style={styles.tocRowTitleLine}>
                    <Text
                      style={[
                        styles.tocRowTitle,
                        {
                          color: isCurrent
                            ? palette.accent
                            : palette.textPrimary,
                          fontWeight: isCurrent ? '700' : '500',
                        },
                      ]}
                      numberOfLines={2}
                    >
                      {card.title}
                    </Text>
                    {isBookmarked ? (
                      <BookmarkIcon size={13} filled color={palette.warm} />
                    ) : null}
                    {card.localOnly ? (
                      <LockIcon size={11} color={palette.accent} />
                    ) : null}
                  </View>
                </View>

                <View style={styles.tocRowRight}>
                  {isCurrent ? (
                    <Text
                      style={[
                        styles.tocCurrentTag,
                        { color: palette.accent },
                      ]}
                    >
                      在读
                    </Text>
                  ) : isRead ? (
                    <Text
                      style={[styles.tocReadTag, { color: palette.textMuted }]}
                    >
                      已读
                    </Text>
                  ) : null}
                  <ChevronIcon
                    size={13}
                    color={isCurrent ? palette.accent : palette.textMuted}
                  />
                </View>
              </Pressable>
            );
          })}
        </View>
      );
    });

  const edgeToEdgeFoliate = useUnifiedFoliateReader && !isComicBook(book);

  return (
    <SafeAreaView
      edges={edgeToEdgeFoliate ? ['left', 'right'] : ['top', 'left', 'right', 'bottom']}
      style={[styles.root, { backgroundColor: palette.canvasBg }]}
    >
      {Platform.OS !== 'web' ? <DawnReaderAmbientBg theme={paperTheme} /> : null}
      <SheetModal
        visible={confirmRefineId === activeCard.id && !activeCard.localOnly}
        title="精炼本章的学习要点" nightMode={readerNightMode}
        subtitle={activeChapter.chapterTitle}
        onClose={() => setConfirmRefineId(null)}>
        <View style={{gap:16, paddingBottom:12}}>
          <Text style={{fontSize:15, lineHeight:24, color:palette.textSecondary}}>
            {canRefine
              ? `将把本章已允许在线使用的 ${unrefined.length} 节标题和正文发送给 ${activeText?.name}（${activeText?.model}）。预计调用 ${unrefined.length} 次，可能产生费用。已精炼的小节与个人批注会跳过。`
              : '请先连接文字 AI。设置后再次确认即可精炼。'}
          </Text>
          <PrimaryButton label={canRefine ? `确认精炼 ${unrefined.length} 节` : '设置文字 AI'}
            disabled={canRefine && !unrefined.length}
            onPress={() => {
              if (canRefine) void handleDistillCurrentChapter();
              else {
                setConfirmRefineId(null);
                router.push('/settings?section=text' as Href);
              }
            }} />
        </View>
      </SheetModal>
      <SheetModal
        visible={unlockSectionId !== null && unlockSectionId === activeCard.id}
        title="允许 AI 使用本节？" nightMode={readerNightMode}
        subtitle={activeCard.title}
        onClose={() => !togglingLocalOnly && setUnlockSectionId(null)}>
        <View style={{gap:18, paddingBottom:12}}>
          <Text style={{fontSize:15, lineHeight:23, color:palette.textSecondary}}>
            开启后，在你主动使用语音对话、提问、精炼或在线朗读时，应用会将本节相关文字发给所选服务。其他小节仍保留各自的权限。
          </Text>
          <PrimaryButton label="允许本节在线使用" loading={togglingLocalOnly}
            onPress={() => void handleToggleSectionLocalOnly()} />
          <Pressable accessibilityRole="button" disabled={togglingLocalOnly} style={{minHeight:40, alignItems:'center'}}
            onPress={() => setUnlockSectionId(null)}>
            <Text style={{fontSize:15,fontWeight:'600',color:palette.accent}}>保持仅本机</Text>
          </Pressable>
        </View>
      </SheetModal>

      {isComicBook(book) ? (
        <View style={{ flex: 1, minHeight: 0, width: '100%' }}>
          <ComicReader
            book={book}
            flatSections={flatSections}
            activeCard={activeCard}
            activeChapter={activeChapter}
            activeGlobalIndex={activeGlobalIndex}
            bookmarkedCardIds={bookmarkedCardIdSet}
            completedCardIds={completedCardIdSet}
            initialTocOpen={rawOpenToc === '1'}
            onBack={handleBack}
            onNavigateSection={handleNavigateToSection}
            onToggleBookmark={() => void handleToggleBookmark()}
            onMarkSectionRead={() => void handleMarkCurrentSectionRead()}
            onShowToast={(msg, type) => showToast(msg, type ?? 'info')}
          />
        </View>
      ) : useUnifiedFoliateReader ? (
        <View style={{ flex: 1, minHeight: 0, width: '100%' }}>
          <WeReadFoliateReader
            book={book}
            flatSections={flatSections}
            activeCard={activeCard}
            activeChapter={activeChapter}
            activeGlobalIndex={activeGlobalIndex}
            readerFontSize={bodyFontSize}
            readerLineHeight={readerLineHeight}
            readerFontFamily={readerFontFamily}
            readerNightMode={readerNightMode}
            safeAreaTop={edgeToEdgeFoliate ? readerStatusBarPolicy.contentTopInset : 0}
            chromeSafeAreaTop={edgeToEdgeFoliate ? readerStatusBarPolicy.chromeTopInset : 0}
            safeAreaBottom={edgeToEdgeFoliate ? safeInsets.bottom : 0}
            onStatusBarPreferenceChange={handleReaderStatusBarChange}
            bookmarkedCardIds={bookmarkedCardIdSet}
            completedCardIds={completedCardIdSet}
            bookReadingNotes={bookReadingNotes}
            audiobookOpen={audiobookOpen}
            audiobookParagraphIndex={audiobookParagraphIndex}
            audiobookSpeaking={audiobookState === 'playing' || audiobookState === 'paused'}
            locateSpeakingNonce={locateSpeakingNonce}
            modalOpen={Boolean(
              readOptions ||
                connectForReading ||
                searchOpen ||
                askAiVisible ||
                unlockSectionId ||
                confirmRefineId ||
                editingNote
            )}
            searchLocate={
              activeBookSearch
                ? {
                    cardId: activeBookSearch.cardId,
                    index: activeBookSearch.index,
                    query: activeBookSearch.query,
                    totalHits: activeBookSearch.hits.length,
                    hitIndex: activeBookSearch.hitIndex,
                  }
                : null
            }
            initialTocOpen={rawOpenToc === '1'}
            canRefineChapter={canRefine && showDistillChapterAction}
            distillingChapter={distillingChapter}
            onBack={handleBack}
            onNavigateSection={handleNavigateToSection}
            onSyncSectionFromEngine={handleSyncSectionFromEngine}
            initialReadingAnchor={savedBookProgress?.cardId === activeCard.id ? savedBookProgress.readingAnchor : undefined}
            onVisibleParagraphChange={handleVisibleParagraphChange}
            onSpeakingVisibilityChange={(inView) => setWebSpeakingOffPage(!inView)}
            onSetFontSize={(sz) => void setReaderFontSize(sz)}
            onSetLineHeight={(lh) => void setReaderLineHeight(lh)}
            onSetFontFamily={(ff) => void setReaderFontFamily(ff)}
            onToggleNightMode={() => void toggleReaderNightMode()}
            onToggleBookmark={() => void handleToggleBookmark()}
            onOpenSearch={openBookSearch}
            onStepSearchHit={stepSearchHit}
            onClearSearchLocate={() => setSearchHit(null)}
            onToggleAudiobook={handleToggleAudiobook}
            onJumpToAudiobookParagraph={handleAudiobookJumpToParagraph}
            onAskAi={(passage, paraIdx) => openAskAiForCurrentCard(passage, paraIdx)}
            onPractice={(passage, paraIdx) =>
              void handlePracticeSection(
                passage,
                undefined,
                paraIdx !== null && paraIdx !== undefined ? { index: paraIdx } : undefined
              )
            }
            onSaveHighlightNote={handleSaveHighlightNoteFromEngine}
            onUpdateHighlightNote={(item, nextNote) =>
              handleUpdateHighlightNoteFromEngine(item, nextNote)
            }
            onDeleteHighlightNote={handleDeleteHighlightNoteFromEngine}
            onEditNoteInModal={(item) => setEditingNote(item)}
            onToggleLocalOnly={() =>
              activeCard.localOnly
                ? setUnlockSectionId(activeCard.id)
                : void handleToggleSectionLocalOnly()
            }
            onRequestDistillChapter={() =>
              activeCard.localOnly
                ? setUnlockSectionId(activeCard.id)
                : setConfirmRefineId(activeCard.id)
            }
            onOpenQuiz={handleOpenQuizForSection}
            onMarkSectionRead={() => void handleMarkCurrentSectionRead()}
            onShowToast={(msg, type) => showToast(msg, type ?? 'info')}
            webnovelContinuation={webnovelContinuationProp}
            webnovelDirectory={webnovelDirectory}
            webnovelPendingChapterIndex={openingWebnovelChapterIndex}
            onOpenWebnovelChapter={(chapterIndex) => void handleOpenWebnovelChapter(chapterIndex)}
          />

          {readOptions && readableParagraphs.length ? (
            <RecitationSheet
              key={`${activeCard.id}::${readOptionsResumeIndex ?? 'cur'}::${readOptionsMessage ? 'err' : 'ok'}`}
              paragraphs={readableParagraphs}
              night={readerNightMode}
              localOnly={isCurrentChapterLocalOnly}
              canUnlockBook={flatSections.length > 1}
              onUnlockSection={handleUnlockSectionForReading}
              onUnlockBook={handleUnlockBookForReading}
              beforeSendOnline={beforeSendOnline}
              initialMessage={readOptionsMessage || undefined}
              fromSearch={!!located && readOptionsResumeIndex === null}
              fromCurrentPage={
                !located &&
                readOptionsResumeIndex === null &&
                visiblePageParagraph?.cardId === activeCard.id
              }
              startAt={
                readOptionsResumeIndex ??
                located?.index ??
                (visiblePageParagraph?.cardId === activeCard.id
                  ? visiblePageParagraph.index
                  : undefined) ??
                (savedBookProgress?.cardId === activeCard.id
                  ? savedBookProgress.listeningParagraph ?? 0
                  : 0)
              }
              onListen={startListening}
              onClose={() => {
                setReadOptions(false);
                setReadOptionsMessage('');
                setReadOptionsResumeIndex(null);
              }}
              onRecite={(text, index) => {
                setReadOptions(false);
                void handlePracticeSection(text, undefined, { index, recite: true });
              }}
              onConnect={openNarrationSetup}
            />
          ) : null}
          <GeminiSetupSheet
            visible={connectForReading && voiceEndpoint?.providerId !== OPENAI_REALTIME_PROVIDER_ID}
            night={readerNightMode}
            onClose={() => setConnectForReading(false)}
            onSaved={() => {
              setConnectForReading(false);
              setReadOptions(true);
            }}
            onAdvanced={() => {
              setConnectForReading(false);
              router.push('/settings');
            }}
          />
          <OpenAISetupSheet
            visible={connectForReading && voiceEndpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID}
            night={readerNightMode}
            onClose={() => setConnectForReading(false)}
            onSaved={() => {
              setConnectForReading(false);
              setReadOptions(true);
            }}
            onAdvanced={() => {
              setConnectForReading(false);
              router.push('/settings');
            }}
          />
          {audiobookOpen && !keyboardVisible ? (
            <View
              pointerEvents="box-none"
              style={[
                styles.audiobookFloatWrap,
                {
                  bottom: width >= 900 ? 62 : 34,
                  zIndex: 62,
                  paddingHorizontal: isWide ? 24 : 12,
                },
              ]}
            >
              <AudiobookBar
                visible={audiobookOpen}
                nightMode={readerNightMode}
                playbackState={audiobookState}
                chapterTitle={audiobookTitle}
                currentParagraphIndex={audiobookParagraphIndex}
                totalParagraphs={readableParagraphs.length}
                progressLabel={
                  playingChapter
                    ? `整章 · 第 ${audiobookParagraphIndex + 1} / ${readableParagraphs.length} 段`
                    : undefined
                }
                buffering={buffering}
                sectionCompleted={audiobookCompleted}
                onNextSection={nextSection ? handleContinueNextSectionFromAudiobook : undefined}
                rate={audiobookRate}
                sleepOption={audiobookSleepOption}
                remainingSleepMinutes={remainingSleepMinutes}
                onLocate={audiobookState !== 'idle' ? handleLocateSpeakingParagraphWeb : undefined}
                freeScroll={webSpeakingOffPage}
                onTogglePlay={handleAudiobookTogglePlay}
                onCycleRate={handleAudiobookCycleRate}
                onCycleSleep={handleAudiobookCycleSleep}
                onPrevParagraph={() => handleAudiobookStepParagraph(-1)}
                onNextParagraph={() => handleAudiobookStepParagraph(1)}
                onClose={handleCloseAudiobook}
              />
            </View>
          ) : null}
        </View>
      ) : (
      <Animated.View
        style={[
          styles.depthWrapper,
          {
            transform: [{ scale: depthScaleAnim }],
            borderRadius: anySheetOpen ? 22 : 0,
          },
        ]}
      >
        <FrostedBlurTarget targetRef={readerBlurTargetRef} style={styles.scrollFlex}>
        {/* 1. 5AC1 极简透明页眉 + 2px 朝霞细进度丝（沉浸模式下隐藏） */}
        {!immersiveMode ? (
          <View
            style={[
              styles.topChromeWrap,
              webTopSafePad > 0 ? { paddingTop: webTopSafePad } : null,
            ]}
          >
            <View
              style={[
                styles.topBar,
                isCompact && styles.topBarCompact,
                { backgroundColor: 'transparent', borderBottomColor: 'transparent' },
              ]}
            >
              <View style={styles.topLeftGroup}>
                <Pressable
                  onPress={handleBack}
                  accessibilityRole="button"
                  accessibilityLabel="返回上一页"
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.silkCircleBtn,
                    {
                      backgroundColor: pressed
                        ? palette.surfaceSoft
                        : palette.surfaceBg,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <BackIcon size={16} color={palette.textPrimary} />
                </Pressable>
                <Text
                  style={[
                    styles.topBookTitle,
                    { color: palette.textPrimary, fontFamily: titleSerifFont },
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  {...(webSerifDataSet ? ({ dataSet: webSerifDataSet } as object) : {})}
                >
                  {book.title}
                </Text>
              </View>

              <View style={styles.topToolGroup}>
                <Pressable accessibilityRole="button" accessibilityLabel="搜索本书"
                  onPress={openBookSearch} hitSlop={3}
                  style={({ pressed }) => [styles.silkCircleBtn, {
                    backgroundColor: pressed || located ? palette.accentSoft : palette.surfaceBg,
                    borderColor: palette.border,
                  }]}>
                  <SearchIcon size={16} color={located ? palette.accent : palette.textPrimary}/>
                </Pressable>
                <Pressable
                  onPress={() => void handleToggleBookmark()}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isActiveCardBookmarked ? '取消本节书签' : '添加本节书签'
                  }
                  accessibilityState={{ selected: isActiveCardBookmarked }}
                  style={({ pressed }) => [
                    styles.silkCircleBtn,
                    {
                      backgroundColor: isActiveCardBookmarked
                        ? palette.warmSoft
                        : pressed
                          ? palette.surfaceSoft
                          : palette.surfaceBg,
                      borderColor: isActiveCardBookmarked
                        ? palette.warmBorder
                        : palette.border,
                    },
                  ]}
                >
                  <Animated.View
                    style={{ transform: [{ scale: bookmarkScaleAnim }] }}
                  >
                    <BookmarkIcon
                      size={14}
                      filled={isActiveCardBookmarked}
                      color={
                        isActiveCardBookmarked
                          ? palette.warm
                          : palette.textPrimary
                      }
                    />
                  </Animated.View>
                </Pressable>

                <Pressable
                  onPress={handleToggleImmersiveMode}
                  accessibilityRole="button"
                  accessibilityLabel="开启沉浸全屏阅读"
                  style={({ pressed }) => [
                    styles.silkCircleBtn,
                    {
                      backgroundColor: pressed
                        ? palette.surfaceSoft
                        : palette.surfaceBg,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
                    <SvgPath d="M4 9V5a1 1 0 0 1 1-1h4m6 0h4a1 1 0 0 1 1 1v4M4 15v4a1 1 0 0 0 1 1h4m6 0h4a1 1 0 0 0 1-1v-4"
                      stroke={palette.textPrimary} strokeWidth="1.9" strokeLinecap="round"/>
                  </Svg>
                </Pressable>
              </View>
            </View>

            {/* 2px 朝霞细进度丝（独立叶组件，滚动零主屏重渲染） */}
            <ReaderProgressWire
              ref={progressWireRef}
              activeGlobalIndex={activeGlobalIndex}
              totalSections={flatSections.length}
              dividerColor={palette.divider}
              accentColor={palette.accent}
              warmColor={palette.warm}
            />
          </View>
        ) : null}

      {/* 2. 正文优先沉浸滚动区 */}
      <ScrollView
        ref={scrollViewRef}
        style={styles.scrollFlex}
        contentContainerStyle={[
          styles.readingScrollContent,
          {
            paddingTop: immersiveMode ? (useFramedWebMobile ? 84 : 48) : 16,
            paddingHorizontal: isWide ? 32 : 20,
            paddingBottom: audiobookOpen ? 196 : 112,
          },
        ]}
        showsVerticalScrollIndicator={false}
        {...(webScrollDataSet ? ({ dataSet: webScrollDataSet } as object) : {})}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={(_w, contentHeight) => {
          applyPendingScrollRestore(contentHeight);
        }}
        onScrollBeginDrag={following.release}
        onScroll={handleReaderScroll}
        scrollEventThrottle={200}
        onScrollEndDrag={(e) => {
          maybeMarkReadOnScrollBottom(e.nativeEvent);
          persistCurrentScrollOffset(e.nativeEvent.contentOffset.y);
        }}
        onMomentumScrollEnd={(e) => {
          maybeMarkReadOnScrollBottom(e.nativeEvent);
          persistCurrentScrollOffset(e.nativeEvent.contentOffset.y);
        }}
      >
        <Animated.View
          style={[
            styles.readingColumn,
            { opacity: chapterFadeAnim },
          ]}
        >
          {/* 章节抬头（轻点抬头空白区可顺滑切换沉浸全屏，不干扰正文段落问 AI） */}
          <Pressable
            ref={!hasRawSourceText && !!activeCard.title.trim() && focusIndex === 0 ? following.target : undefined}
            onPress={handleToggleImmersiveMode}
            accessibilityRole="button"
            accessibilityLabel={
              immersiveMode
                ? '轻点章节抬头退出沉浸模式'
                : '轻点章节抬头进入沉浸全屏阅读'
            }
            style={[styles.chapterHeader, !hasRawSourceText && located?.index === 0 && { backgroundColor: palette.activeParaBg }]}
          >
            <View style={styles.chapterEyebrowRow}>
              <Text
                style={[styles.chapterEyebrow, { color: palette.warm }]}
                numberOfLines={1}
              >
                {titleMatchesChapter ? (hasRawSourceText ? '原文' : '精读') : chapterLine}
                {'  ·  '}第 {activeGlobalIndex + 1} 节 / 共 {flatSections.length} 节
              </Text>
              <Text
                style={[styles.chapterEyebrowHint, { color: palette.textMuted }]}
                numberOfLines={1}
              >
                {hasRawSourceText ? '点段落摘录' : '点段落提问'}
              </Text>
            </View>

            <Text
              style={[
                styles.chapterTitle,
                {
                  color: palette.textPrimary,
                  fontSize: Math.min(34, bodyFontSize + 6),
                  lineHeight: Math.round(Math.min(34, bodyFontSize + 6) * 1.36),
                  fontFamily: titleSerifFont,
                },
              ]}
              accessibilityRole="header"
              {...(webSerifDataSet ? ({ dataSet: webSerifDataSet } as object) : {})}
            >
              {activeCard.title}
            </Text>
          </Pressable>

          {/* 本节元数据与单节仅本机切换（克制单行胶囊） */}
          {!immersiveMode && (
            <View style={styles.sectionMetaPills}>
              <Text style={{flex:1, color:palette.textSecondary, fontSize:12.5}} numberOfLines={1}>
                已读 {book.readProgressPercent}%
                {!hasRawSourceText && activeCard.mastery !== 'new'
                  ? '  ·  ' + getBookMasteryLabel(activeCard, todayDate) : ''}
              </Text>

              <Pressable
                onPress={() => activeCard.localOnly ? setUnlockSectionId(activeCard.id) : void handleToggleSectionLocalOnly()}
                disabled={togglingLocalOnly}
                accessibilityRole="button"
                accessibilityLabel={
                  activeCard.localOnly
                    ? '本节当前仅本机，点击解除仅本机限制'
                    : '本节当前允许在线 AI，点击设为仅本机'
                }
                style={({ pressed }) => [
                  styles.smallMetaPill,
                  {
                    backgroundColor: activeCard.localOnly
                      ? palette.accentSoft
                      : palette.surfaceSoft,
                    borderColor: activeCard.localOnly
                      ? palette.accentBorder
                      : palette.border,
                    opacity: pressed || togglingLocalOnly ? 0.72 : 1,
                  },
                ]}
              >
                {activeCard.localOnly
                  ? <LockIcon size={13} color={palette.accent} />
                  : <ShieldIcon size={13} color={palette.textSecondary} />
                }
                <Text
                  style={[
                    styles.smallMetaPillText,
                    {
                      color: activeCard.localOnly
                        ? palette.accent
                        : palette.textSecondary,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {activeCard.localOnly ? '仅本机' : '允许 AI'}
                </Text>
              </Pressable>

              {activeCard.mastery === 'new' && !hasRawSourceText ? (
                <Pressable
                  onPress={() => void handleMarkUnderstood()}
                  accessibilityRole="button" disabled={markingUnderstood}
                  accessibilityHint="把本节加入复习计划，阅读进度单独记录"
                  style={[
                    styles.smallMetaPill,
                    {
                      backgroundColor: palette.accentSoft,
                      borderColor: palette.accentBorder,
                    },
                  ]}
                >
                  <CheckIcon size={11} color={palette.accent} />
                  <Text
                    style={[
                      styles.smallMetaPillText,
                      { color: palette.accent },
                    ]}
                  >
                    {markingUnderstood ? '记录中…' : '加入复习'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          )}

          <Pressable
            onPress={handleToggleImmersiveMode}
            accessibilityRole="button"
            accessibilityLabel="轻点空白切换沉浸模式"
            style={styles.headerDividerTapArea}
          >
            <View
              style={[styles.headerDivider, { backgroundColor: palette.divider }]}
            />
          </Pressable>

          {/* 3. 正文渲染：Web 端拖动划选文字呼出气泡，移动端长按段落呼出气泡，避免单击误触 */}
          {hasRawSourceText ? (
            <View
              style={styles.rawTextArticle}
              {...(Platform.OS === 'web'
                ? ({
                    dataSet: {
                      readerTheme: paperTheme,
                      readerArticle: '1',
                    },
                  } as Record<string, unknown>)
                : {})}
            >
              {displayRawParagraphs.map((paraObj, idx) => {
                const isSpeaking = audioFollow && audiobookParagraphIndex === idx;
                const isMatch = located?.index === idx;
                const isBubbleOpen = bubbleParaIdx === idx && !askAiVisible;
                const activeBubbleText = (
                  (isBubbleOpen ? bubbleSelectedText : null)?.trim() ||
                  paraObj.text
                ).trim();
                const isSelected =
                  (askAiVisible && askAiSelectedParaIdx === idx) ||
                  (Platform.OS !== 'web' && isBubbleOpen) ||
                  isMatch;
                const headingFontSize =
                  paraObj.headingLevel <= 2
                    ? Math.min(30, bodyFontSize + 4)
                    : Math.min(26, bodyFontSize + 2);
                const webParaDataAttr =
                  Platform.OS === 'web'
                    ? ({ dataSet: { readerParaIdx: String(idx) } } as Record<
                        string,
                        unknown
                      >)
                    : {};
                const paraTextNode = (
                  <Text
                    selectable
                    style={[
                      paraObj.isHeading
                        ? styles.rawSubheadingText
                        : styles.rawParagraphText,
                      {
                        fontSize: paraObj.isHeading
                          ? headingFontSize
                          : bodyFontSize,
                        lineHeight: paraObj.isHeading
                          ? Math.round(headingFontSize * 1.42)
                          : bodyLineHeight,
                        color: palette.textPrimary,
                        ...(paraObj.isHeading
                          ? { fontFamily: titleSerifFont }
                          : bodyFontFamily
                            ? { fontFamily: bodyFontFamily }
                            : {}),
                      },
                    ]}
                  >
                    {paraObj.text}
                  </Text>
                );

                return (
                  <View
                    key={`raw-para-${activeCard.id}-${idx}`}
                    ref={isSpeaking || isMatch ? following.target : undefined}
                    {...webParaDataAttr}
                    style={[
                      styles.rawParagraphBlock,
                      paraObj.isHeading && styles.rawSubheadingBlock,
                      isSpeaking && {
                        backgroundColor: palette.speakingParaBg,
                        borderLeftWidth: 2.5,
                        borderLeftColor: palette.speakingParaBorder,
                      },
                      isSelected && {
                        backgroundColor: palette.activeParaBg,
                        borderLeftWidth: 2.5,
                        borderLeftColor: palette.activeParaBorder,
                      },
                    ]}
                  >
                    {isSpeaking ? (
                      <View style={styles.speakingBadgeRow}>
                        <SoundWaveIcon size={11} color={palette.accent} />
                        <Text
                          style={[
                            styles.speakingBadgeText,
                            { color: palette.accent },
                          ]}
                        >
                          {audiobookState === 'paused' ? '已暂停 · 第' : buffering ? '准备朗读第' : '正在朗读第'} {idx + 1} 段
                        </Text>
                      </View>
                    ) : null}

                    {Platform.OS === 'web' ? (
                      <View>{paraTextNode}</View>
                    ) : (
                      <Pressable
                        onPress={() => {
                          if (
                            audiobookOpen &&
                            (idx !== audiobookParagraphIndex || audiobookState !== 'playing')
                          ) {
                            handleAudiobookJumpToParagraph(idx);
                            return;
                          }
                          handleNativeParagraphTap();
                        }}
                        onLongPress={() =>
                          handleSelectParagraphForAi(paraObj.text, idx)
                        }
                        delayLongPress={320}
                        accessibilityLabel={
                          audiobookOpen
                            ? `第 ${idx + 1} 段：轻点从本段开始朗读，长按划选提问或存笔记`
                            : `第 ${idx + 1} 段：轻点进入沉浸，长按划选提问或存笔记`
                        }
                      >
                        {paraTextNode}
                      </Pressable>
                    )}

                    {isBubbleOpen ? (
                      <View
                        style={[
                          styles.inlineBubbleRow,
                          bubbleLeftOffset !== null
                            ? {
                                justifyContent: 'flex-start',
                                paddingLeft: bubbleLeftOffset,
                              }
                            : null,
                        ]}
                        {...(Platform.OS === 'web'
                          ? ({ dataSet: { readerBubble: '1' } } as Record<
                              string,
                              unknown
                            >)
                          : {})}
                      >
                        <View
                          style={[
                            styles.inlineBubble,
                            { backgroundColor: bubbleBgColor },
                          ]}
                        >
                          <Pressable
                            onPress={() => {
                              clearParagraphBubble(true);
                              openAskAiForCurrentCard(activeBubbleText, idx);
                            }}
                            accessibilityRole="button"
                            accessibilityLabel="针对选中文字问原文"
                            style={({ pressed }) => [
                              styles.inlineBubbleBtn,
                              pressed && { opacity: 0.76 },
                            ]}
                          >
                            <Text style={styles.inlineBubbleBtnText}>
                              ✦ 问原文
                            </Text>
                          </Pressable>

                          <View style={styles.inlineBubbleDivider} />

                          <Pressable
                            onPress={() =>
                              void handleQuickSaveParagraphNote(activeBubbleText)
                            }
                            accessibilityRole="button"
                            accessibilityLabel="保存选中内容到读书笔记"
                            style={({ pressed }) => [
                              styles.inlineBubbleBtn,
                              pressed && { opacity: 0.76 },
                            ]}
                          >
                            <Text style={styles.inlineBubbleBtnText}>
                              存笔记
                            </Text>
                          </Pressable>

                          <Pressable
                            onPress={() => {
                              clearParagraphBubble(true);
                              void handlePracticeSection(
                                activeBubbleText,
                                undefined,
                                { index: idx }
                              );
                            }}
                            accessibilityRole="button"
                            accessibilityLabel="用选中内容开口练"
                            style={({ pressed }) => [
                              styles.inlineBubbleWarmBtn,
                              {
                                backgroundColor: palette.warmSolid,
                                opacity: pressed ? 0.85 : 1,
                              },
                            ]}
                          >
                            <Text style={styles.inlineBubbleWarmText}>
                              用这句练
                            </Text>
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}

              {/* 原书底部折叠卡片：本节提炼卡片与知识要点 */}
              <View
                style={[
                  styles.collapsibleCard,
                  {
                    backgroundColor: palette.surfaceBg,
                    borderColor: palette.border,
                  },
                ]}
              >
                <Pressable
                  onPress={() => setDistilledPanelExpanded((prev) => !prev)}
                  accessibilityRole="button"
                  aria-expanded={distilledPanelExpanded}
                  style={styles.collapsibleHeader}
                >
                  <View style={styles.collapsibleHeaderCopy}>
                    <Text
                      style={[
                        styles.collapsibleTitle,
                        { color: palette.textPrimary },
                      ]}
                    >
                      {refined ? 'AI 学习要点与笔记' : '本节笔记与精炼'}
                    </Text>
                    <Text
                      style={[
                        styles.collapsibleSub,
                        { color: palette.textSecondary },
                      ]}
                    >
                      {distilledPanelExpanded
                        ? '收起笔记'
                        : refined ? '查看核心观点、示例与个人批注' : '记录想法，或让 AI 帮你整理原文'}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.collapseChip,
                      { backgroundColor: palette.accentSoft },
                    ]}
                  >
                    <Text
                      style={[
                        styles.collapseChipText,
                        { color: palette.accent },
                      ]}
                    >
                      {distilledPanelExpanded ? '收起' : '展开'}
                    </Text>
                  </View>
                </Pressable>

                {distilledPanelExpanded ? (
                  <View
                    style={[
                      styles.collapsibleBody,
                      { borderTopColor: palette.divider },
                    ]}
                  >
                    {refined ? renderCuratedKnowledgeBody(true) : null}

                    {/* 按章按需 AI 精炼与个人批注（收拢于提炼抽屉内，保持正文页尾如 5AC1 般纯净） */}
                    {showDistillChapterAction ? (
                      <View
                        style={[
                          styles.distillCard,
                          {
                            backgroundColor: palette.surfaceSoft,
                            borderColor: palette.border,
                            marginTop: 12,
                          },
                        ]}
                      >
                        <View style={styles.distillCopy}>
                          <View style={styles.distillTitleRow}>
                            <SparkIcon size={14} color={palette.accent} />
                            <Text
                              style={[
                                styles.distillTitle,
                                { color: palette.textPrimary },
                              ]}
                            >
                              提炼核心观点和口语示例
                            </Text>
                          </View>
                          <Text
                            style={[
                              styles.distillDesc,
                              { color: palette.textSecondary },
                            ]}
                          >
                            {activeCard.localOnly
                              ? '本节仅保存在本机。开放本节后可以进一步选择是否精炼。'
                              : '仅处理本章允许在线使用、尚未精炼的小节。'}
                          </Text>
                        </View>
                        <View style={styles.distillActionWrap}>
                          {distillingChapter ? (
                            <View style={styles.distillingRow}>
                              <ActivityIndicator size="small" color={palette.accent} />
                              <Pressable
                                onPress={handleCancelDistillChapter}
                                accessibilityRole="button"
                                style={[
                                  styles.distillCancelBtn,
                                  {
                                    borderColor: palette.border,
                                    backgroundColor: palette.surfaceBg,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.distillCancelText,
                                    { color: palette.textSecondary },
                                  ]}
                                >
                                  取消
                                </Text>
                              </Pressable>
                            </View>
                          ) : (
                            <Pressable
                              onPress={() => activeCard.localOnly
                                ? setUnlockSectionId(activeCard.id)
                                : setConfirmRefineId(activeCard.id)}
                              accessibilityLabel={activeCard.localOnly ? '设置本节权限' : 'AI 精炼本章'}
                              accessibilityRole="button"
                              style={({ pressed }) => [
                                styles.distillBtn,
                                {
                                  backgroundColor: palette.accentSoft,
                                  borderColor: palette.accentBorder,
                                  opacity: pressed ? 0.78 : 1,
                                },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.distillBtnText,
                                  {
                                    color: palette.accent,
                                  },
                                ]}
                              >
                                {activeCard.localOnly ? '设置本节权限' : 'AI 精炼本章'}
                              </Text>
                            </Pressable>
                          )}
                        </View>
                      </View>
                    ) : null}

                    {/* 本节批注编辑区 */}
                    <View
                      style={[
                        styles.noteInlineWrap,
                        { borderTopColor: palette.divider },
                      ]}
                    >
                      <Pressable
                        onPress={() => setNoteExpanded((prev) => !prev)}
                        accessibilityRole="button"
                        aria-expanded={noteExpanded}
                        style={styles.noteInlineHeader}
                      >
                        <View style={styles.collapsibleHeaderCopy}>
                          <Text
                            style={[
                              styles.collapsibleTitle,
                              { color: palette.textPrimary },
                            ]}
                          >
                            我的本节批注
                          </Text>
                          <Text
                            style={[
                              styles.collapsibleSub,
                              { color: palette.textSecondary },
                            ]}
                            numberOfLines={1}
                          >
                            {activeCard.userNote?.trim()
                              ? activeCard.userNote.trim()
                              : '记下你在生活里的真实体会或金句灵感'}
                          </Text>
                        </View>
                        <Text
                          style={[styles.noteToggleLink, { color: palette.accent }]}
                        >
                          {noteExpanded ? '收起' : '写批注'}
                        </Text>
                      </Pressable>

                      {noteExpanded ? (
                        <View style={{ marginTop: 10, gap: 8 }}>
                          <TextInput
                            value={noteDraft}
                            onChangeText={setNoteDraft}
                            multiline
                            textAlignVertical="top"
                            placeholder="写下你的阅读批注、复盘感悟，或打算明天试着说的一句话…"
                            placeholderTextColor={palette.textMuted}
                            accessibilityLabel="我的阅读批注"
                            style={[
                              styles.noteInput,
                              {
                                backgroundColor: palette.canvasBg,
                                borderColor: palette.border,
                                color: palette.textPrimary,
                              },
                            ]}
                          />
                          <View style={styles.noteActionRow}>
                            <Text
                              style={[
                                styles.noteHintText,
                                {
                                  color: noteSavedHintVisible
                                    ? palette.accent
                                    : palette.textMuted,
                                },
                              ]}
                            >
                              {noteSavedHintVisible
                                ? '✓ 已保存到本机'
                                : noteDraft.trim().length > 0
                                  ? `${noteDraft.trim().length} 字`
                                  : '仅保存在本机'}
                            </Text>
                            <Pressable
                              onPress={() => void handleSaveSectionNote()}
                              disabled={savingNote}
                              style={[
                                styles.saveNoteBtn,
                                {
                                  backgroundColor: palette.accentSolid,
                                  opacity: savingNote ? 0.65 : 1,
                                },
                              ]}
                            >
                              <Text style={styles.saveNoteBtnText}>
                                {savingNote ? '保存中…' : '保存批注'}
                              </Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  </View>
                ) : null}
              </View>
            </View>
          ) : (
            renderCuratedKnowledgeBody(false)
          )}

          {/* 5. 本节已有划线读书笔记（仅有笔记时展示） */}
          {sectionReadingNotes.length > 0 ? (
            <View
              style={[
                styles.notesListCard,
                {
                  backgroundColor: palette.surfaceBg,
                  borderColor: palette.border,
                },
              ]}
            >
              <Text
                style={[styles.notesListTitle, { color: palette.textPrimary }]}
              >
                本节读书笔记（{sectionReadingNotes.length}）
              </Text>
              {sectionReadingNotes.map((item) => (
                <View
                  key={item.id}
                  style={[
                    styles.readingNoteItem,
                    {
                      backgroundColor: palette.surfaceSoft,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  {item.passage ? (
                    <Text
                      style={[
                        styles.readingNoteQuote,
                        {
                          color: palette.textSecondary,
                          borderLeftColor: palette.accent,
                        },
                      ]}
                      numberOfLines={3}
                    >
                      {item.passage}
                    </Text>
                  ) : null}
                  <Text
                    style={[
                      styles.readingNoteContent,
                      { color: palette.textPrimary },
                    ]}
                  >
                    {item.note}
                  </Text>
                  <View style={styles.readingNoteFooter}>
                    <Pressable
                      onPress={() => setEditingNote(item)}
                      accessibilityRole="button" accessibilityLabel="编辑这条划线笔记"
                      hitSlop={8}
                    >
                      <Text
                        style={[
                          styles.readingNoteEdit,
                          { color: palette.accent },
                        ]}
                      >
                        编辑笔记
                      </Text>
                    </Pressable>
                  </View>
                </View>
              ))}
            </View>
          ) : null}

          {/* 6. 翻页导航：上一节 / 下一节（在线网文支持按章实时加载） */}
          {(nextUnloadedWebnovelChapter || (webnovelContinuationProp && !nextSection)) ? (
            <Pressable
              disabled={Boolean(openingWebnovelChapterIndex) || Boolean(webnovelContinuationProp?.loading)}
              onPress={() => {
                if (nextUnloadedWebnovelChapter) {
                  void handleOpenWebnovelChapter(nextUnloadedWebnovelChapter.index);
                } else {
                  webnovelContinuationProp?.onLoadMore();
                }
              }}
              accessibilityRole="button"
              style={({ pressed }) => ({
                marginBottom: 12,
                paddingVertical: 12,
                paddingHorizontal: 16,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: palette.accentBorder,
                backgroundColor: palette.accentSoft,
                alignItems: 'center',
                opacity:
                  openingWebnovelChapterIndex || webnovelContinuationProp?.loading
                    ? 0.65
                    : pressed
                      ? 0.82
                      : 1,
              })}
            >
              <Text style={{ fontSize: 13.5, fontWeight: '700', color: palette.accent }}>
                {openingWebnovelChapterIndex
                  ? `正在加载第 ${openingWebnovelChapterIndex} 章…`
                  : webnovelContinuationProp?.loading
                    ? '正在加载下一章…'
                    : nextUnloadedWebnovelChapter
                      ? `下一章：${nextUnloadedWebnovelChapter.title}`
                      : '加载下一章'}
              </Text>
            </Pressable>
          ) : null}
          <View style={styles.pagerRow}>
            <Pressable
              disabled={!prevSection && !prevUnloadedWebnovelChapter}
              onPress={() => {
                if (prevUnloadedWebnovelChapter) {
                  void handleOpenWebnovelChapter(prevUnloadedWebnovelChapter.index);
                } else if (prevSection) {
                  handleNavigateToSection(prevSection, {
                    markPreviousRead: false,
                  });
                }
              }}
              accessibilityRole="button"
              accessibilityLabel="上一节"
              accessibilityState={{ disabled: !prevSection && !prevUnloadedWebnovelChapter }}
              style={({ pressed }) => [
                styles.pagerBtn,
                {
                  backgroundColor: palette.surfaceBg,
                  borderColor: palette.border,
                  opacity:
                    !prevSection && !prevUnloadedWebnovelChapter
                      ? 0.42
                      : pressed
                        ? 0.78
                        : 1,
                },
              ]}
            >
              <Text
                style={[styles.pagerBtnLabel, { color: palette.textPrimary }]}
              >
                {prevUnloadedWebnovelChapter ? '‹ 上一章' : '‹ 上一节'}
              </Text>
              {prevUnloadedWebnovelChapter ? (
                <Text
                  style={[styles.pagerBtnSub, { color: palette.textMuted }]}
                  numberOfLines={1}
                >
                  {prevUnloadedWebnovelChapter.title}
                </Text>
              ) : prevSection ? (
                <Text
                  style={[styles.pagerBtnSub, { color: palette.textMuted }]}
                  numberOfLines={1}
                >
                  {prevSection.card.title}
                </Text>
              ) : null}
            </Pressable>

            <Pressable
              disabled={!nextSection && !nextUnloadedWebnovelChapter}
              onPress={() => {
                if (nextUnloadedWebnovelChapter) {
                  void handleOpenWebnovelChapter(nextUnloadedWebnovelChapter.index);
                } else if (nextSection) {
                  handleNavigateToSection(nextSection, {
                    markPreviousRead: true,
                  });
                }
              }}
              accessibilityRole="button"
              accessibilityLabel="下一节"
              accessibilityState={{ disabled: !nextSection && !nextUnloadedWebnovelChapter }}
              style={({ pressed }) => [
                styles.pagerBtn,
                styles.pagerBtnRight,
                {
                  backgroundColor: palette.surfaceBg,
                  borderColor: palette.border,
                  opacity:
                    !nextSection && !nextUnloadedWebnovelChapter
                      ? 0.42
                      : pressed
                        ? 0.78
                        : 1,
                },
              ]}
            >
              <Text
                style={[styles.pagerBtnLabel, { color: palette.textPrimary }]}
              >
                {nextUnloadedWebnovelChapter ? '下一章 ›' : '下一节 ›'}
              </Text>
              {nextUnloadedWebnovelChapter ? (
                <Text
                  style={[styles.pagerBtnSub, { color: palette.textMuted }]}
                  numberOfLines={1}
                >
                  {nextUnloadedWebnovelChapter.title}
                </Text>
              ) : nextSection ? (
                <Text
                  style={[styles.pagerBtnSub, { color: palette.textMuted }]}
                  numberOfLines={1}
                >
                  {nextSection.card.title}
                </Text>
              ) : null}
            </Pressable>
          </View>

          {/* 7. 章末「读完这一章」三步闭环卡片 + 显式「✓ 标记本节已读」按钮 */}
          <View
            style={[
              styles.closureCard,
              {
                backgroundColor: palette.surfaceBg,
                borderColor: palette.border,
              },
            ]}
          >
            <View style={styles.closureHeaderRow}>
              <View style={styles.closureHeader}>
                <Text
                  style={[styles.closureEyebrow, { color: palette.accent }]}
                >
                  读完这一节
                </Text>
                <Text
                  style={[
                    styles.closureTitle,
                    { color: palette.textPrimary, fontFamily: titleSerifFont },
                  ]}
                >
                  试着用自己的话说一遍
                </Text>
              </View>

              <Pressable
                onPress={() => void handleMarkCurrentSectionRead()}
                disabled={markingSectionRead}
                accessibilityRole="button"
                accessibilityLabel={
                  isActiveCardCompleted ? '本节已读' : '标记本节已读'
                }
                accessibilityState={{ selected: isActiveCardCompleted }}
                style={({ pressed }) => [
                  styles.markReadBtn,
                  {
                    backgroundColor: isActiveCardCompleted
                      ? palette.accentSoft
                      : palette.surfaceSoft,
                    borderColor: isActiveCardCompleted
                      ? palette.accentBorder
                      : palette.border,
                    opacity: pressed || markingSectionRead ? 0.78 : 1,
                  },
                ]}
              >
                <CheckIcon
                  size={12}
                  color={
                    isActiveCardCompleted
                      ? palette.accent
                      : palette.textSecondary
                  }
                />
                <Text
                  style={[
                    styles.markReadBtnText,
                    {
                      color: isActiveCardCompleted
                        ? palette.accent
                        : palette.textPrimary,
                    },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  {isActiveCardCompleted ? '本节已读' : '标已读'}
                </Text>
              </Pressable>
            </View>

            <View style={styles.closureBtnRow}>
              <Pressable
                onPress={() => {
                  openAskAiForCurrentCard(chapterKeyPassage, null);
                }}
                accessibilityRole="button"
                accessibilityLabel="问原文"
                style={({ pressed }) => [
                  styles.closureBtn,
                  {
                    backgroundColor: palette.surfaceSoft,
                    borderColor: palette.border,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <SparkIcon size={15} color={palette.accent} />
                <Text
                  style={[
                    styles.closureBtnText,
                    { color: palette.textPrimary },
                  ]}
                >
                  问原文
                </Text>
              </Pressable>

              <Pressable
                onPress={handleOpenQuizForSection}
                accessibilityRole="button"
                accessibilityLabel="抽一题"
                style={({ pressed }) => [
                  styles.closureBtn,
                  {
                    backgroundColor: palette.accentSoft,
                    borderColor: palette.accentBorder,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <CheckIcon size={15} color={palette.accent} />
                <Text
                  style={[styles.closureBtnText, { color: palette.accent }]}
                >
                  抽一题
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void handlePracticeSection()}
                accessibilityRole="button"
                accessibilityLabel="用本节开口练"
                style={({ pressed }) => [
                  styles.closureBtn,
                  {
                    backgroundColor: palette.warmSolid,
                    borderColor: palette.warmSolid,
                    opacity: pressed ? 0.84 : 1,
                  },
                ]}
              >
                <MicIcon size={15} color="#FFFFFF" />
                <Text style={[styles.closureBtnText, { color: '#FFFFFF' }]}>
                  开口练
                </Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      </ScrollView>
      </FrostedBlurTarget>

      <FrostedBlurTargetContext.Provider value={readerBlurTargetRef}>
        {immersiveMode ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.immersiveFloatingBar,
              useFramedWebMobile ? { top: 44 } : null,
            ]}
          >
            <Pressable
              onPress={handleToggleImmersiveMode}
              accessibilityRole="button"
              accessibilityLabel="退出沉浸模式，显示工具栏"
              style={({ pressed }) => [
                styles.immersiveExitPill,
                webBlurStyle,
                {
                  backgroundColor: dockBgColor,
                  borderColor: palette.border,
                  overflow: 'hidden',
                  opacity: pressed ? 0.8 : 0.96,
                },
              ]}
            >
              <FrostedGlassBackdrop
                variant={readerFrosted.key}
                kind="pill"
                borderRadius={999}
                webStyleHandled
              />
              <Text
                style={[
                  styles.immersiveExitPillText,
                  { color: palette.textSecondary, zIndex: 1 },
                ]}
              >
                双击正文或点此退出沉浸
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* 续读位置恢复轻提示条（1.8s 自动淡出，遵循 useReduceMotion） */}
        {restoreHintVisible ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.restoreHintFloat,
              {
                opacity: restoreHintOpacity,
                backgroundColor: palette.surfaceElevated,
                borderColor: palette.accentBorder,
              },
            ]}
          >
            <Text style={[styles.restoreHintText, { color: palette.accent }]}>
              已回到上次阅读位置
            </Text>
          </Animated.View>
        ) : null}

      {/* 8. 底部悬浮 AI 听书控制条（位于 5AC1 底栏上方） */}
      {readOptions && readableParagraphs.length ? (
        <RecitationSheet
          key={`${activeCard.id}::${readOptionsResumeIndex ?? 'cur'}::${readOptionsMessage ? 'err' : 'ok'}`}
          paragraphs={readableParagraphs}
          night={readerNightMode}
          localOnly={isCurrentChapterLocalOnly}
          canUnlockBook={flatSections.length > 1}
          onUnlockSection={handleUnlockSectionForReading}
          onUnlockBook={handleUnlockBookForReading}
          beforeSendOnline={beforeSendOnline}
          initialMessage={readOptionsMessage || undefined}
          fromSearch={!!located && readOptionsResumeIndex === null}
          fromCurrentPage={
            !located &&
            readOptionsResumeIndex === null &&
            visiblePageParagraph?.cardId === activeCard.id
          }
          startAt={
            readOptionsResumeIndex ??
            located?.index ??
            (visiblePageParagraph?.cardId === activeCard.id
              ? visiblePageParagraph.index
              : undefined) ??
            (savedBookProgress?.cardId === activeCard.id ? savedBookProgress.listeningParagraph ?? 0 : 0)
          }
          onListen={startListening}
          onClose={() => {
            setReadOptions(false);
            setReadOptionsMessage('');
            setReadOptionsResumeIndex(null);
          }}
          onRecite={(text, index) => {
            setReadOptions(false);
            void handlePracticeSection(text, undefined, { index, recite: true });
          }}
          onConnect={openNarrationSetup} />
      ) : null}
      <GeminiSetupSheet visible={connectForReading && voiceEndpoint?.providerId !== OPENAI_REALTIME_PROVIDER_ID} night={readerNightMode}
        onClose={() => setConnectForReading(false)}
        onSaved={() => { setConnectForReading(false); setReadOptions(true); }}
        onAdvanced={() => { setConnectForReading(false); router.push('/settings'); }} />
      <OpenAISetupSheet visible={connectForReading && voiceEndpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID} night={readerNightMode}
        onClose={() => setConnectForReading(false)}
        onSaved={() => { setConnectForReading(false); setReadOptions(true); }}
        onAdvanced={() => { setConnectForReading(false); router.push('/settings'); }} />
      {audiobookOpen && !immersiveMode && !keyboardVisible ? (
        <View
          pointerEvents="box-none"
          ref={following.bar}
          style={[
            styles.audiobookFloatWrap,
            { paddingHorizontal: isWide ? 24 : 12 },
          ]}
        >
          <AudiobookBar
            visible={audiobookOpen}
            nightMode={readerNightMode}
            playbackState={audiobookState}
            chapterTitle={audiobookTitle}
            currentParagraphIndex={audiobookParagraphIndex}
            totalParagraphs={readableParagraphs.length}
            progressLabel={
              playingChapter
                ? `整章 · 第 ${audiobookParagraphIndex + 1} / ${readableParagraphs.length} 段`
                : undefined
            }
            buffering={buffering}
            sectionCompleted={audiobookCompleted}
            onNextSection={nextSection ? handleContinueNextSectionFromAudiobook : undefined}
            rate={audiobookRate}
            sleepOption={audiobookSleepOption}
            remainingSleepMinutes={remainingSleepMinutes}
            onLocate={audiobookState !== 'idle' ? following.restore : undefined}
            freeScroll={following.freeScroll}
            onTogglePlay={handleAudiobookTogglePlay}
            onCycleRate={handleAudiobookCycleRate}
            onCycleSleep={handleAudiobookCycleSleep}
            onPrevParagraph={() => handleAudiobookStepParagraph(-1)}
            onNextParagraph={() => handleAudiobookStepParagraph(1)}
            onClose={handleCloseAudiobook}
          />
        </View>
      ) : null}

      {/* 8.5 5AC1 贴底 Aa 排版浮层（字号 / 行距 / 字体 / 宣纸·羊皮·深松三态纸色） */}
      {typographyOpen && !immersiveMode ? (
        <View pointerEvents="box-none" style={styles.typoPopoverWrap}>
          <View
            style={[
              styles.typoPopoverCard,
              webBlurStyle,
              {
                backgroundColor: dockBgColor,
                borderColor: palette.border,
              },
            ]}
          >
            <FrostedGlassBackdrop
              variant={readerFrosted.key}
              kind="popover"
              borderRadius={20}
              webStyleHandled
            />
            <View style={[styles.typoPopoverRow, styles.zAbove]}>
              <Text
                style={[styles.typoLabel, { color: palette.textSecondary }]}
              >
                字号
              </Text>
              <View style={styles.typoPopoverPills}>
                <Pressable
                  onPress={() => void setReaderFontSize(bodyFontSize - 2)}
                  disabled={bodyFontSize <= 16}
                  accessibilityRole="button"
                  accessibilityLabel="减小字号"
                  style={[
                    styles.typoPopBtn,
                    {
                      backgroundColor: palette.surfaceSoft,
                      borderColor: palette.border,
                      opacity: bodyFontSize <= 16 ? 0.4 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.typoPopBtnText,
                      { color: palette.textPrimary },
                    ]}
                  >
                    A−
                  </Text>
                </Pressable>
                <Text
                  style={[
                    styles.typoValueText,
                    { color: palette.textPrimary },
                  ]}
                >
                  {bodyFontSize}
                </Text>
                <Pressable
                  onPress={() => void setReaderFontSize(bodyFontSize + 2)}
                  disabled={bodyFontSize >= 30}
                  accessibilityRole="button"
                  accessibilityLabel="增大字号"
                  style={[
                    styles.typoPopBtn,
                    {
                      backgroundColor: palette.surfaceSoft,
                      borderColor: palette.border,
                      opacity: bodyFontSize >= 30 ? 0.4 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.typoPopBtnText,
                      { color: palette.textPrimary },
                    ]}
                  >
                    A＋
                  </Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.typoPopoverRow}>
              <Text
                style={[styles.typoLabel, { color: palette.textSecondary }]}
              >
                行距
              </Text>
              <View style={styles.typoPopoverPills}>
                {LINE_HEIGHT_OPTIONS.map((opt) => {
                  const active = readerLineHeight === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => void setReaderLineHeight(opt.key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[
                        styles.typoPopBtn,
                        {
                          backgroundColor: active
                            ? palette.accentSolid
                            : palette.surfaceSoft,
                          borderColor: active
                            ? palette.accentSolid
                            : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.typoPopBtnText,
                          {
                            color: active
                              ? palette.accentTextOnSolid
                              : palette.textSecondary,
                          },
                          WEB_NOWRAP_STYLE,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.typoPopoverRow}>
              <Text
                style={[styles.typoLabel, { color: palette.textSecondary }]}
              >
                字体
              </Text>
              <View style={styles.typoPopoverPills}>
                {FONT_FAMILY_OPTIONS.map((opt) => {
                  const active = readerFontFamily === opt.key;
                  return (
                    <Pressable
                      key={opt.key}
                      onPress={() => void setReaderFontFamily(opt.key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[
                        styles.typoPopBtn,
                        {
                          backgroundColor: active
                            ? palette.accentSolid
                            : palette.surfaceSoft,
                          borderColor: active
                            ? palette.accentSolid
                            : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.typoPopBtnText,
                          {
                            color: active
                              ? palette.accentTextOnSolid
                              : palette.textSecondary,
                          },
                          WEB_NOWRAP_STYLE,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.typoPopoverRow}>
              <Text
                style={[styles.typoLabel, { color: palette.textSecondary }]}
              >
                纸色
              </Text>
              <View style={styles.typoPopoverPills}>
                {(
                  [
                    { key: 'day', label: '宣纸', bg: '#FAF8F4', fg: '#1B2421' },
                    { key: 'sepia', label: '羊皮', bg: '#F4ECDC', fg: '#2C2318' },
                    { key: 'night', label: '深松', bg: '#1B2421', fg: '#E9EFEA' },
                  ] as const
                ).map((item) => {
                  const active = paperTheme === item.key;
                  return (
                    <Pressable
                      key={item.key}
                      onPress={() => handleSelectPaperTheme(item.key)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      style={[
                        styles.paperSwatchBtn,
                        {
                          backgroundColor: item.bg,
                          borderColor: active ? palette.warm : palette.border,
                          borderWidth: active ? 1.8 : 1,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.paperSwatchText,
                          { color: item.fg },
                          WEB_NOWRAP_STYLE,
                        ]}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        </View>
      ) : null}

      {/* 8.75 手机友好底部悬浮查找条（单手拇指热区：上一处 / 下一处 / 回列表 / 关闭） */}
      {activeBookSearch && !searchOpen && !audiobookOpen && !typographyOpen && !keyboardVisible ? (
        <View
          pointerEvents="box-none"
          style={[
            styles.floatingFindWrap,
            { bottom: immersiveMode ? 24 : 84 },
          ]}
        >
          <View
            style={[
              styles.floatingFindPill,
              webBlurStyle,
              {
                backgroundColor: dockBgColor,
                borderColor: palette.border,
              },
            ]}
          >
            <FrostedGlassBackdrop
              variant={readerFrosted.key}
              kind="pill"
              borderRadius={23}
              webStyleHandled
            />
            <Pressable
              onPress={openBookSearch}
              accessibilityRole="button"
              accessibilityLabel="查看全部搜索结果"
              style={({ pressed }) => [
                styles.floatingFindQueryBtn,
                styles.zAbove,
                pressed && { opacity: 0.72 },
              ]}
            >
              <SearchIcon size={14} color={palette.accent} />
              <Text
                numberOfLines={1}
                style={[styles.floatingFindQueryText, { color: palette.textPrimary }]}
              >
                {activeBookSearch.query}
              </Text>
              <Text
                style={[
                  styles.floatingFindCountText,
                  { color: palette.textSecondary },
                ]}
              >
                {activeBookSearch.hits.length > 0
                  ? `${activeBookSearch.hitIndex + 1}/${activeBookSearch.hits.length}`
                  : `第 ${activeBookSearch.index + 1} 段`}
              </Text>
            </Pressable>

            <View
              style={[
                styles.floatingFindSep,
                { backgroundColor: palette.border },
              ]}
            />

            <View style={styles.floatingFindNavGroup}>
              <Pressable
                onPress={() => stepSearchHit(-1)}
                disabled={activeBookSearch.hits.length <= 1}
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel="上一处搜索结果"
                style={({ pressed }) => [
                  styles.floatingFindIconBtn,
                  activeBookSearch.hits.length <= 1 && { opacity: 0.35 },
                  pressed && { backgroundColor: palette.accentSoft },
                ]}
              >
                <Text
                  style={[
                    styles.floatingFindArrow,
                    { color: palette.textPrimary },
                  ]}
                >
                  ↑
                </Text>
              </Pressable>
              <Pressable
                onPress={() => stepSearchHit(1)}
                disabled={activeBookSearch.hits.length <= 1}
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel="下一处搜索结果"
                style={({ pressed }) => [
                  styles.floatingFindIconBtn,
                  activeBookSearch.hits.length <= 1 && { opacity: 0.35 },
                  pressed && { backgroundColor: palette.accentSoft },
                ]}
              >
                <Text
                  style={[
                    styles.floatingFindArrow,
                    { color: palette.textPrimary },
                  ]}
                >
                  ↓
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setSearchHit(null)}
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel="关闭查找条"
                style={({ pressed }) => [
                  styles.floatingFindIconBtn,
                  pressed && { backgroundColor: palette.accentSoft },
                ]}
              >
                <Text
                  style={[
                    styles.floatingFindArrow,
                    { color: palette.textSecondary, fontSize: 17 },
                  ]}
                >
                  ×
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}

      {/* 8.8 5AC1 底部融合胶囊（左侧丝绸阅读囊：目录·听书·Aa + 右侧呼吸朝霞伴读球） */}
      {!immersiveMode && !keyboardVisible ? (
        <View pointerEvents="box-none" style={styles.dock5ac1Wrap}>
          <View pointerEvents="none" style={[styles.dockBacking, { backgroundColor: palette.canvasBg }]} />
          <View style={styles.dock5ac1Inner}>
            <View
              style={[
                styles.dock5ac1Pill,
                webBlurStyle,
                {
                  backgroundColor: dockBgColor,
                  borderColor: palette.border,
                },
              ]}
            >
              <FrostedGlassBackdrop
                variant={readerFrosted.key}
                kind="pill"
                borderRadius={999}
                webStyleHandled
              />
              <Pressable
                onPress={() => {
                  setTypographyOpen(false);
                  setTocOpen(true);
                }}
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel="打开章节目录"
                style={({ pressed }) => [
                  styles.dockToolBtn,
                  styles.zAbove,
                  pressed && { backgroundColor: palette.surfaceSoft },
                ]}
              >
                <TocLinesIcon size={14} color={palette.textSecondary} />
                <Text
                  style={[
                    styles.dockToolText,
                    { color: palette.textSecondary },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  目录
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  setTypographyOpen(false);
                  handleToggleAudiobook();
                }}
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel={
                  audiobookOpen ? '关闭听书' : '朗读与跟读'
                }
                accessibilityState={{ selected: audiobookOpen }}
                style={({ pressed }) => [
                  styles.dockToolBtn,
                  audiobookOpen && { backgroundColor: palette.accentSoft },
                  pressed && !audiobookOpen && {
                    backgroundColor: palette.surfaceSoft,
                  },
                ]}
              >
                <HeadphonesIcon
                  size={14}
                  color={
                    audiobookOpen ? palette.accent : palette.textSecondary
                  }
                />
                <Text
                  style={[
                    styles.dockToolText,
                    {
                      color: audiobookOpen
                        ? palette.accent
                        : palette.textSecondary,
                    },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  朗读
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  if (!typographyOpen && audiobookOpen) {
                    handleCloseAudiobook();
                  }
                  setTypographyOpen((prev) => !prev);
                }}
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel="排版与纸色切换"
                aria-expanded={typographyOpen}
                style={({ pressed }) => [
                  styles.dockToolBtn,
                  typographyOpen && { backgroundColor: palette.accentSoft },
                  pressed && !typographyOpen && {
                    backgroundColor: palette.surfaceSoft,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.dockToolText,
                    {
                      color: typographyOpen
                        ? palette.accent
                        : palette.textSecondary,
                      fontWeight: '700',
                    },
                    WEB_NOWRAP_STYLE,
                  ]}
                >
                  Aa
                </Text>
              </Pressable>
            </View>

            <MiniDawnOrbButton
              selection={!!located}
              onPress={() => void (located
                ? handlePracticeSection(readableParagraphs[located.index], undefined, { index: located.index })
                : handlePracticeSection())}
              reduceMotion={reduceMotion}
            />
          </View>
        </View>
      ) : null}
      </FrostedBlurTargetContext.Provider>
      </Animated.View>
      )}

      {/* 9. 章节目录抽屉（Web 与原生端统一使用同窗口实时模糊磨砂抽屉，Android 硬件返回键由 BackHandler 接管） */}
      {tocOpen ? (
        Platform.OS === 'web' ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              styles.tocModalRoot,
              styles.tocModalRootNarrow,
              { zIndex: 60 },
            ]}
          >
            <Pressable
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: palette.backdrop },
              ]}
              onPress={() => setTocOpen(false)}
              accessibilityRole="button"
              accessibilityLabel="关闭目录"
            />
            <View
              style={[
                styles.tocSheet,
                styles.tocSheetNarrow,
                webDrawerBlurStyle,
                {
                  backgroundColor:
                    Platform.OS === 'web'
                      ? 'transparent'
                      : readerFrosted.glassDrawerFallback,
                  borderColor: readerFrosted.border,
                  maxHeight: Math.round(height * 0.82),
                },
              ]}
            >
              <View
                style={[styles.tocSheetHandle, { backgroundColor: palette.border }]}
              />
              <View
                style={[
                  styles.tocSheetHeader,
                  { borderBottomColor: palette.divider },
                ]}
              >
                <View style={styles.tocHeaderLead}>
                  <BookCover
                    size="sm"
                    coverUri={book.coverUri}
                    coverColor={book.coverColor}
                    coverAccent={book.coverAccent}
                    title={book.title}
                    author={book.author}
                    categoryLabel={book.categoryLabel}
                    source={book.source}
                    localOnly={book.privacyScope === 'all_local'}
                    showBadge={false}
                    style={styles.tocBookCover}
                  />
                  <View style={styles.tocHeaderCopy}>
                    <Text
                      style={[
                        styles.tocSheetTitle,
                        { color: palette.textPrimary, fontFamily: titleSerifFont },
                      ]}
                      numberOfLines={1}
                    >
                      《{book.title}》目录
                    </Text>
                    <Text
                      style={[
                        styles.tocSheetSubtitle,
                        { color: palette.textSecondary },
                      ]}
                    >
                      {webnovelDirectory
                        ? `共 ${webnovelDirectory.totalChapters} 章（已载入 ${book.chapters.length} 章）`
                        : `${book.chapters.length} 章`}{' '}
                      · {book.totalCards} 节 · 阅读{' '}
                      {book.readProgressPercent}% · 掌握 {book.masteryPercent}%
                    </Text>
                  </View>
                </View>
                <Pressable
                  onPress={() => setTocOpen(false)}
                  accessibilityRole="button"
                  accessibilityLabel="关闭目录"
                  style={[
                    styles.tocCloseBtn,
                    {
                      backgroundColor: palette.surfaceSoft,
                      borderColor: palette.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.tocCloseText,
                      { color: palette.textPrimary },
                    ]}
                  >
                    关闭
                  </Text>
                </Pressable>
              </View>

              <ScrollView
                style={styles.tocScroll}
                contentContainerStyle={styles.tocScrollContent}
                showsVerticalScrollIndicator={false}
              >
                {renderTocChapterEntries()}
                {webnovelContinuationProp && !webnovelDirectory ? (
                  <Pressable
                    disabled={webnovelContinuationProp.loading}
                    onPress={webnovelContinuationProp.onLoadMore}
                    accessibilityRole="button"
                    style={({ pressed }) => ({
                      marginTop: 12,
                      marginBottom: 20,
                      paddingVertical: 12,
                      paddingHorizontal: 14,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: palette.accentBorder,
                      backgroundColor: palette.accentSoft,
                      alignItems: 'center',
                      opacity: webnovelContinuationProp.loading ? 0.65 : pressed ? 0.82 : 1,
                    })}
                  >
                    <Text style={{ fontSize: 13, fontWeight: '700', color: palette.accent }}>
                      {webnovelContinuationProp.loading
                        ? '正在加载下一章…'
                        : '加载下一章'}
                    </Text>
                  </Pressable>
                ) : null}
              </ScrollView>
            </View>
          </View>
        ) : (
          <FrostedBlurTargetContext.Provider value={readerBlurTargetRef}>
            <View
              accessibilityViewIsModal
              style={[
                StyleSheet.absoluteFill,
                styles.tocModalRoot,
                isWide ? styles.tocModalRootWide : styles.tocModalRootNarrow,
                { zIndex: 60 },
              ]}
            >
              <Pressable
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: palette.backdrop },
                ]}
                onPress={() => setTocOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="关闭目录"
              />

              <View
                style={[
                  styles.tocSheet,
                  isWide ? styles.tocSheetWide : styles.tocSheetNarrow,
                  {
                    backgroundColor: 'transparent',
                    borderColor: readerFrosted.border,
                    maxHeight: Math.round(height * 0.86),
                  },
                ]}
              >
                <FrostedGlassBackdrop
                  variant={readerFrosted.key}
                  kind="drawer"
                  borderRadius={isWide ? 22 : undefined}
                  borderTopLeftRadius={!isWide ? 26 : undefined}
                  borderTopRightRadius={!isWide ? 26 : undefined}
                  webStyleHandled
                />
                <View
                  style={[styles.tocSheetHandle, styles.zAbove, { backgroundColor: palette.border }]}
                />
                <View
                  style={[
                    styles.tocSheetHeader,
                    styles.zAbove,
                    { borderBottomColor: palette.divider },
                  ]}
                >
                  <View style={styles.tocHeaderLead}>
                    <BookCover
                      size="sm"
                      coverUri={book.coverUri}
                      coverColor={book.coverColor}
                      coverAccent={book.coverAccent}
                      title={book.title}
                      author={book.author}
                      categoryLabel={book.categoryLabel}
                      source={book.source}
                      localOnly={book.privacyScope === 'all_local'}
                      showBadge={false}
                      style={styles.tocBookCover}
                    />
                    <View style={styles.tocHeaderCopy}>
                      <Text
                        style={[
                          styles.tocSheetTitle,
                          { color: palette.textPrimary },
                        ]}
                        numberOfLines={1}
                      >
                        《{book.title}》目录
                      </Text>
                      <Text
                        style={[
                          styles.tocSheetSubtitle,
                          { color: palette.textSecondary },
                        ]}
                      >
                        {webnovelDirectory
                          ? `共 ${webnovelDirectory.totalChapters} 章（已载入 ${book.chapters.length} 章）`
                          : `${book.chapters.length} 章`}{' '}
                        · {book.totalCards} 节 · 阅读进度{' '}
                        {book.readProgressPercent}% · 掌握度 {book.masteryPercent}%
                      </Text>
                    </View>
                  </View>
                  <Pressable
                    onPress={() => setTocOpen(false)}
                    accessibilityRole="button"
                    accessibilityLabel="关闭目录"
                    style={[
                      styles.tocCloseBtn,
                      {
                        backgroundColor: palette.surfaceSoft,
                        borderColor: palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.tocCloseText,
                        { color: palette.textPrimary },
                      ]}
                    >
                      关闭
                    </Text>
                  </Pressable>
                </View>

                <ScrollView
                  style={styles.tocScroll}
                  contentContainerStyle={styles.tocScrollContent}
                  showsVerticalScrollIndicator
                >
                  {renderTocChapterEntries()}
                </ScrollView>
              </View>
            </View>
          </FrostedBlurTargetContext.Provider>
        )
      ) : null}

      {searchOpen ? (
        <BookSearch
          bookTitle={book.title}
          sections={flatSections}
          currentCardId={activeCard?.id ?? null}
          heading={formatChapterHeading}
          initialQuery={activeBookSearch?.query ?? ''}
          initialScope={activeBookSearch?.scope ?? 'book'}
          night={readerNightMode}
          onLocate={locatePassage}
          onClose={() => setSearchOpen(false)}
        />
      ) : null}

      {editingNote ? <ReadingNoteEditor key={editingNote.id} item={editingNote}
        night={readerNightMode} onClose={() => setEditingNote(null)} /> : null}

      {/* 10. 划词 / 选段问 AI 弹窗（严格读取冻结来源 askAiSource，零越权零漂移） */}
      {askAiVisible && askAiSource ? <ReaderAskAiSheet
        visible
        destination={canRefine && activeText ? activeText : null}
        onSetup={() => { handleCloseAskAi(); router.push('/settings?section=text' as Href); }}
        onPermission={() => { handleCloseAskAi(); setUnlockSectionId(askAiSource.cardId); }}
        onClose={handleCloseAskAi}
        passage={askAiPassage}
        bookTitle={askAiSource?.bookTitle ?? book.title}
        chapterTitle={askAiSource?.chapterTitle ?? activeChapter.chapterTitle}
        nightMode={readerNightMode}
        localOnly={askAiSource ? askAiSource.localOnly : activeCard.localOnly === true}
        loading={askAiLoading}
        activeAction={askAiAction}
        answer={askAiAnswer}
        usedOnlineModel={askAiUsedOnline}
        crossBookMatches={askAiCrossMatches}
        errorMessage={askAiError}
        onSelectAction={(action, customQuestion) => {
          if (!askAiSource) return;
          void runAskAboutPassage(
            askAiPassage,
            action,
            askAiSource,
            customQuestion
          );
        }}
        onSaveHighlight={handleSaveHighlightAsNote}
        onPracticePassage={(passage) =>
          void handlePracticeSection(passage, askAiSource ?? undefined)
        }
        onOpenCrossBook={handleOpenCrossBookMatch}
      /> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scrollFlex: {
    flex: 1,
  },
  // ---- 顶部轻量工具栏 ----
  topBar: {
    minHeight: 52,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  topBarCompact: {
    paddingHorizontal: 10,
    gap: 6,
  },
  topLeftGroup: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  topIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  topBookTitle: {
    flex: 1,
    minWidth: 0,
    fontFamily: typography.fontFamily.serif,
    fontSize: 15,
    fontWeight: '700',
  },
  topBarSpacer: {
    width: 34,
  },
  findRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, marginBottom: 5,
    borderRadius: 14, paddingHorizontal: 12 },
  findAgain: { flex: 1, flexDirection: 'row', minHeight: 39, gap: 10, alignItems: 'center' },
  findText: { fontSize: 12, fontWeight: '600' },
  endFind: { minHeight: 39, justifyContent: 'center', paddingHorizontal: 4 },
  topToolGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  typoLabel: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  typoValueText: {
    fontSize: 12.5,
    fontWeight: '600',
    minWidth: 36,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  // ---- 正文沉浸区 ----
  readingScrollContent: {
    paddingTop: 24,
  },
  readingColumn: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    gap: 20,
  },
  chapterHeader: {
    gap: 10,
  },
  chapterEyebrow: {
    flex:1,
    fontSize: 12.5,
    fontWeight: '500',
    letterSpacing: 0.2,
  },
  chapterTitle: {
    fontFamily: typography.fontFamily.serif,
    fontWeight: '700',
  },
  sectionMetaPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  smallMetaPill: {
    minHeight: 37,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  smallMetaPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  headerDivider: {
    height: 1,
    width: '100%',
  },
  // ---- 真实原书正文 ----
  rawTextArticle: {
    gap: 14,
  },
  rawParagraphBlock: {
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginHorizontal: -12,
  },
  rawParagraphText: {
    fontFamily: typography.fontFamily.serif,
  },
  // ---- 内置精读排版 ----
  curatedStack: {
    gap: 20,
  },
  leadBox: {
    borderLeftWidth: 3,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  leadText: {
    fontSize: 15,
    lineHeight: 25,
  },
  sectionBlock: {
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionAccentBar: {
    width: 3.5,
    height: 15,
    borderRadius: 3,
  },
  sectionHeading: {
    fontFamily: typography.fontFamily.serif,
    fontSize: 16.5,
    fontWeight: '700',
  },
  paragraphWrap: {
    borderRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 6,
    marginHorizontal: -6,
  },
  paragraphText: {
    fontFamily: typography.fontFamily.serif,
  },
  lifeCaseBox: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  contrastGrid: {
    gap: 12,
  },
  contrastGridWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  contrastCard: {
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 7,
  },
  contrastCardHalf: {
    flex: 1,
    minWidth: 0,
  },
  contrastTitle: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  contrastBody: {
    fontSize: 14.5,
    lineHeight: 24,
  },
  mantraBox: {
    borderLeftWidth: 4,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 6,
  },
  mantraEyebrow: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  mantraText: {
    fontFamily: typography.fontFamily.serif,
    fontWeight: '600',
  },
  // ---- 折叠卡与批注 ----
  collapsibleCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  collapsibleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  collapsibleHeaderCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  collapsibleTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  collapsibleSub: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  collapseChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  collapseChipText: {
    fontSize: 12,
    fontWeight: '700',
  },
  collapsibleBody: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  // ---- 单章 AI 精炼卡片 ----
  distillCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  distillCopy: {
    flex: 1,
    minWidth: 200,
    gap: 4,
  },
  distillTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  distillTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  distillDesc: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  distillActionWrap: {
    flexShrink: 0,
  },
  distillBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  distillBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  distillingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  distillCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  distillCancelText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  // ---- 本节读书笔记 ----
  notesListCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  notesListTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  readingNoteItem: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 6,
  },
  readingNoteQuote: {
    fontSize: 12.5,
    lineHeight: 19,
    borderLeftWidth: 2.5,
    paddingLeft: 8,
  },
  readingNoteContent: {
    fontSize: 13.5,
    lineHeight: 21,
  },
  readingNoteFooter: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  readingNoteEdit: {
    paddingVertical: 7,
    paddingHorizontal: 6,
    fontSize: 13,
    fontWeight: '600',
  },
  noteToggleLink: {
    fontSize: 13,
    fontWeight: '700',
  },
  noteInput: {
    minHeight: 88,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 21,
  },
  noteActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  noteHintText: {
    fontSize: 12,
  },
  saveNoteBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  saveNoteBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  // ---- 翻页导航 ----
  pagerRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 12,
    marginTop: 6,
  },
  pagerBtn: {
    flex: 1,
    minWidth: 0,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 3,
  },
  pagerBtnRight: {
    alignItems: 'flex-end',
  },
  pagerBtnLabel: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  pagerBtnSub: {
    fontSize: 12,
  },
  // ---- 章末三步闭环卡片 ----
  closureCard: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    gap: 14,
  },
  closureHeader: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  closureEyebrow: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  closureTitle: {
    fontFamily: typography.fontFamily.serif,
    fontSize: 14.5,
    fontWeight: '700',
  },
  closureBtnRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  closureBtn: {
    flex: 1,
    minHeight: 42,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  closureBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  // ---- 悬浮听书条（停靠在 5AC1 底栏上方） ----
  audiobookFloatWrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 74,
    zIndex: 24,
  },
  // ---- 目录抽屉 Modal ----
  tocModalRoot: {
    flex: 1,
  },
  tocModalRootWide: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  tocModalRootNarrow: {
    justifyContent: 'flex-end',
  },
  tocSheet: {
    width: '100%',
    borderWidth: 1,
    overflow: 'hidden',
  },
  tocSheetWide: {
    maxWidth: 560,
    borderRadius: 22,
  },
  tocSheetNarrow: {
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
  },
  tocSheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 999,
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 2,
  },
  tocSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  tocHeaderCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  tocSheetTitle: {
    fontFamily: typography.fontFamily.serif,
    fontSize: 16.5,
    fontWeight: '700',
  },
  tocSheetSubtitle: {
    fontSize: 12,
  },
  tocCloseBtn: {
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  tocCloseText: {
    fontSize: 12.5,
    fontWeight: '600',
  },
  tocScroll: {
    maxHeight: 520,
    zIndex: 1,
  },
  tocScrollContent: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 14,
  },
  tocChapterGroup: {
    paddingBottom: 12,
    borderBottomWidth: 1,
    gap: 6,
  },
  tocChapterHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 4,
  },
  tocChapterTitle: {
    flex: 1,
    minWidth: 0,
    fontFamily: typography.fontFamily.serif,
    fontSize: 14.5,
    fontWeight: '700',
  },
  tocChapterMeta: {
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  tocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 11,
  },
  tocRowNum: {
    fontFamily: typography.fontFamily.serif,
    fontStyle: 'italic',
    fontSize: 13,
    width: 22,
    flexShrink: 0,
  },
  tocRowCopy: {
    flex: 1,
    minWidth: 0,
  },
  tocRowTitleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  tocRowTitle: {
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  tocRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  tocCurrentTag: {
    fontSize: 12,
    fontWeight: '700',
  },
  tocReadTag: {
    fontSize: 12,
  },
  // ---- 空状态 ----
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 10,
  },
  emptyTitle: {
    fontFamily: typography.fontFamily.serif,
    fontSize: 18,
    fontWeight: '700',
  },
  emptyDesc: {
    fontSize: 13.5,
    textAlign: 'center',
  },
  emptyBackBtn: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: radius.pill,
  },
  emptyBackBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  immersiveFloatingBar: {
    position: 'absolute',
    top: 10,
    left: 16,
    right: 16,
    zIndex: 25,
    flexDirection: 'row',
    justifyContent: 'center',
  },
  immersiveExitPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  immersiveExitPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  restoreHintFloat: {
    position: 'absolute',
    top: 66,
    alignSelf: 'center',
    zIndex: 24,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  restoreHintText: {
    fontSize: 12,
    fontWeight: '600',
  },
  headerDividerTapArea: {
    paddingVertical: 4,
  },
  rawSubheadingBlock: {
    marginTop: 6,
    paddingTop: 12,
  },
  rawSubheadingText: {
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  closureHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  markReadBtn: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    borderWidth: 1,
    flexShrink: 0,
  },
  markReadBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
  tocHeaderLead: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tocBookCover: {
    width: 40,
    height: 56,
    flexShrink: 0,
  },
  // ---- 5AC1 朝霞伴读球专属样式 ----
  depthWrapper: {
    flex: 1,
    overflow: 'hidden',
  },
  topChromeWrap: {
    zIndex: 18,
  },
  silkCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  progressWireTrack: {
    height: 2,
    marginHorizontal: 18,
    borderRadius: 2,
    overflow: 'hidden',
  },
  progressWireFillWrap: {
    height: 2,
    borderRadius: 2,
    overflow: 'hidden',
  },
  chapterEyebrowRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  chapterEyebrowHint: {
    fontSize: 12,
    fontWeight: '500',
    flexShrink: 1,
  },
  speakingBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  speakingBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  inlineBubbleRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 8,
  },
  inlineBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 7,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: 'rgba(255, 248, 236, 0.14)',
    shadowColor: '#121916',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 18,
    elevation: 6,
  },
  inlineBubbleDivider: {
    width: 1,
    height: 12,
    backgroundColor: 'rgba(255, 248, 236, 0.18)',
  },
  inlineBubbleBtn: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  inlineBubbleBtnText: {
    color: '#F2F7F4',
    fontSize: 12,
    fontWeight: '600',
  },
  inlineBubbleWarmBtn: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
  inlineBubbleWarmText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  floatingFindWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 27,
    alignItems: 'center',
  },
  floatingFindPill: {
    position: 'relative',
    overflow: 'hidden',
    width: '100%',
    maxWidth: 440,
    minHeight: 46,
    borderRadius: 23,
    borderWidth: 1,
    paddingLeft: 14,
    paddingRight: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    shadowColor: '#16201C',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.14,
    shadowRadius: 18,
    elevation: 7,
  },
  floatingFindQueryBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  floatingFindQueryText: {
    fontSize: 13.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  floatingFindCountText: {
    fontSize: 12,
    fontWeight: '600',
  },
  floatingFindSep: {
    width: 1,
    height: 18,
  },
  floatingFindNavGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  floatingFindIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floatingFindArrow: {
    fontSize: 16,
    fontWeight: '700',
  },
  typoPopoverWrap: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 74,
    zIndex: 28,
    alignItems: 'center',
  },
  typoPopoverCard: {
    position: 'relative',
    overflow: 'hidden',
    width: '100%',
    maxWidth: 420,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 13,
    gap: 10,
    shadowColor: '#18211E',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 8,
  },
  typoPopoverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    zIndex: 1,
  },
  typoPopoverPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  typoPopBtn: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  typoPopBtnText: {
    fontSize: 12,
    fontWeight: '600',
  },
  paperSwatchBtn: {
    height: 36,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paperSwatchText: {
    fontSize: 12,
    fontWeight: '600',
  },
  dock5ac1Wrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 14,
    zIndex: 26,
    alignItems: 'center',
  },
  dockBacking: { position: 'absolute', top: -8, left: -14, right: -14, bottom: -14 },
  dock5ac1Inner: {
    width: '100%',
    maxWidth: 420,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dock5ac1Pill: {
    position: 'relative',
    overflow: 'hidden',
    flex: 1,
    minHeight: 48,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    shadowColor: '#18211E',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.09,
    shadowRadius: 24,
    elevation: 6,
  },
  dockToolBtn: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    zIndex: 1,
  },
  zAbove: {
    zIndex: 1,
  },
  dockToolText: {
    fontSize: 12,
    fontWeight: '600',
  },
  miniOrbTouch: {
    width: 54,
    height: 54,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'visible',
  },
  miniOrbHalo: {
    position: 'absolute',
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1.5,
    borderColor: 'rgba(240, 123, 64, 0.38)',
  },
  miniOrbCore: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: '#E3682C',
    shadowColor: '#E4692D',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.36,
    shadowRadius: 16,
    elevation: 7,
  },
  miniOrbSvgBg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 0,
  },
  miniOrbIconLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  noteInlineWrap: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  noteInlineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
