import { BookSpotlight, GuideShelf } from '../../src/components/GuideShelf';
import { guideArt } from '../../src/components/guideArt';
import { mostRecentBookCall } from '../../src/state/dialogueResume';
import { useCoverTransition } from '../../src/components/useCoverTransition';
import { PersonalJacket } from '../../src/components/PersonalJacket';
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
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useRouter, type Href } from 'expo-router';
import {
  BOOK_COVER_PALETTE,
  BackIcon,
  Badge,
  BookIcon,
  CheckIcon,
  ChevronIcon,
  MicIcon,
  PaperCard,
  RefreshIcon,
  ScreenShell,
  SearchIcon,
  SecondaryButton,
  SheetModal,
  SparkIcon,
  useReduceMotion,
  useResponsiveLayout,
} from '../../src/components';
import { DIMENSION_META, type Dimension, type KnowledgeItem } from '../../src/domain/types';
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

function Dawn3DBookCover({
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
  const normalizedUri = coverUri?.trim() ?? '';
  const { imageLoaded, imageFailed, imageOpacity, onLoad, onError } = useCoverTransition(normalizedUri);
  const showRealImage = normalizedUri.length > 0 && !imageFailed;
  const midColor = darkenHex(coverColor, 0.68);
  const darkColor = darkenHex(coverColor, 0.42);
  const webBoxShadow = angled
    ? '-6px 11px 18px rgba(18,28,24,0.18), 1px 2px 5px rgba(18,28,24,0.09), inset 3.5px 0 6px rgba(0,0,0,0.28), inset 4.5px 0 1px rgba(255,255,255,0.26)'
    : '0 8px 16px rgba(18,28,24,0.14), 0 2px 4px rgba(18,28,24,0.07), inset 3px 0 5px rgba(0,0,0,0.26), inset 4px 0 1px rgba(255,255,255,0.24)';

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
              imprint={code}
            />
          ) : null}

          {showRealImage ? (
            <Animated.Image
              source={{ uri: normalizedUri }}
              resizeMode="cover"
              fadeDuration={0}
              onLoad={onLoad}
              onError={onError}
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
}

const FEATURED_TAB_ID = '__featured__';
const CATEGORY_PAGE_SIZE = 18;
const ALL_BOOKS_PAGE_SIZE = 24;
const SEARCH_RESULT_LIMIT = 50;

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
  const reduceMotion = useReduceMotion();
  const { isWide, isCompact, width } = useResponsiveLayout();
  const gridColumns =
    width >= 1240 ? 6 : width >= 1020 ? 5 : width >= 630 ? 4 : width < 349 ? 2 : 3;
  const coverWidth = Math.min(isWide ? 132 : 115, Math.max(74,
    Math.floor((width - (isWide ? 220 : 40)) / gridColumns * 0.79)));
  const spotlightWidth = isWide ? 129 : isCompact ? 78 : 96;
  // 2A1 朝霞画廊：手机/Web 端 3 列 × 2 排 = 6 本（零拥挤、与主推去重）
  const featuredGridBatchSize = Math.max(6, gridColumns * 2);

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
  const loadBookSourceCatalog = useAppStore((s) => s.loadBookSourceCatalog);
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

  // 页面视图状态
  const [activeTabId, setActiveTabId] = useState<string>(FEATURED_TAB_ID);
  const [featuredBatchIndex, setFeaturedBatchIndex] = useState<number>(0);
  const [browseAllExpanded, setBrowseAllExpanded] = useState<boolean>(false);
  const [browseAllVisibleCount, setBrowseAllVisibleCount] =
    useState<number>(ALL_BOOKS_PAGE_SIZE);
  const [categoryVisibleCount, setCategoryVisibleCount] =
    useState<number>(CATEGORY_PAGE_SIZE);
  const [scenarioBatchIndex, setScenarioBatchIndex] = useState<number>(0);
  const [startingScenarioId, setStartingScenarioId] = useState<string | null>(
    null
  );
  const [resumingLastChat, setResumingLastChat] = useState<boolean>(false);

  // 搜索 Sheet
  const [guideSearch, setGuideSearch] = useState(false);
  const [searchOpen, setSearchOpen] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // 选书详情 Sheet
  const [selectedBook, setSelectedBook] = useState<BookSourceBookItem | null>(
    null
  );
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
  // 2A1 动效：换一组图标旋转 + 网格两段式交错洗牌 + 抽屉开启背景景深缩放
  const shuffleSpinAnim = useRef(new Animated.Value(0)).current;
  const gridSwapOpacity = useRef(new Animated.Value(1)).current;
  const gridSwapTranslateY = useRef(new Animated.Value(0)).current;
  const surfaceDepthAnim = useRef(new Animated.Value(0)).current;
  const shuffleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [gridAnimEpoch, setGridAnimEpoch] = useState<number>(0);

  const isAnySheetOpen = searchOpen || selectedBook !== null;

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

  const handleShuffleFeatured = useCallback(() => {
    if (shuffleTimerRef.current) {
      clearTimeout(shuffleTimerRef.current);
      shuffleTimerRef.current = null;
    }
    if (reduceMotion) {
      setFeaturedBatchIndex((prev) => prev + 1);
      setGridAnimEpoch((prev) => prev + 1);
      showToast('已为你换一批精选书目', 'info');
      return;
    }
    shuffleSpinAnim.stopAnimation();
    shuffleSpinAnim.setValue(0);
    Animated.timing(shuffleSpinAnim, {
      toValue: 1,
      duration: 520,
      easing: Easing.out(Easing.back(1.2)),
      useNativeDriver: Platform.OS !== 'web',
    }).start();

    Animated.parallel([
      Animated.timing(gridSwapOpacity, {
        toValue: 0,
        duration: 145,
        easing: Easing.out(Easing.quad),
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.timing(gridSwapTranslateY, {
        toValue: -7,
        duration: 145,
        easing: Easing.out(Easing.quad),
        useNativeDriver: Platform.OS !== 'web',
      }),
    ]).start();

    shuffleTimerRef.current = setTimeout(() => {
      shuffleTimerRef.current = null;
      setFeaturedBatchIndex((prev) => prev + 1);
      setGridAnimEpoch((prev) => prev + 1);
      gridSwapTranslateY.setValue(0);
      gridSwapOpacity.setValue(1);
      showToast('已为你换一批精选书目', 'info');
    }, 150);
  }, [reduceMotion, shuffleSpinAnim, gridSwapOpacity, gridSwapTranslateY, showToast]);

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
    () => bookSources.filter((src) => src.enabled),
    [bookSources]
  );

  const resolvedActiveSource = useMemo(() => {
    if (activeBookSourceId) {
      const matched = enabledBookSources.find(
        (src) => src.id === activeBookSourceId
      );
      if (matched) return matched;
    }
    return enabledBookSources[0] ?? null;
  }, [enabledBookSources, activeBookSourceId]);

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

  // 切换分类时重置分页与场景轮换
  useEffect(() => {
    setCategoryVisibleCount(CATEGORY_PAGE_SIZE);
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

  useEffect(() => {
    return () => {
      if (shuffleTimerRef.current) {
        clearTimeout(shuffleTimerRef.current);
      }
    };
  }, []);

  // 安全获取目录书的真实封面 URI：
  // - 私有鉴权源：严禁直传需鉴权 HTTP 地址导致 401 裂图，仅返回 Store 鉴权缓存的 data:image/... URI；
  // - 公共书源：直接走轻量缩略图直连，保持秒开体验。
  const resolveCoverUri = (book: BookSourceBookItem): string | null => {
    if (!activeSourceId) return null;
    if (isPrivateAuthSource) {
      const cached =
        privateBookCoverDataUris[`${activeSourceId}:${book.id.trim()}`];
      return isSafeDataImageUri(cached) ? cached : null;
    }
    return getCoverUriForCatalogBook(activeSourceId, book);
  };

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

    // 先温和按经典度组织基础顺序，再交给 rankBooksByInterests 按兴趣置前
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
  }, [activeCatalog, userInterests, bookSourceCoversBySourceId]);

  // 顶部推荐主卡（Lead Card）：随「换一组」轮换且与下方 3 列零重复
  const leadBook = useMemo<BookSourceBookItem | null>(() => {
    if (rankedFeaturedPool.length === 0) return null;
    const start = activeSourceId ? rankedFeaturedPool.slice(0, 8).findIndex(
      book => !!getCoverUriForCatalogBook(activeSourceId, book)
    ) : 0;
    const idx = (Math.max(0, start) + featuredBatchIndex) % rankedFeaturedPool.length;
    return rankedFeaturedPool[idx] ?? rankedFeaturedPool[0] ?? null;
  }, [
    rankedFeaturedPool,
    featuredBatchIndex,
    activeSourceId,
    bookSourceCoversBySourceId,
    getCoverUriForCatalogBook,
  ]);

  const leadScenarios = useMemo<DialogueScenarioTemplate[]>(() => {
    if (!leadBook) return [];
    return getScenariosForBook({
      source: 'user',
      title: leadBook.title,
      dimension: leadBook.dimension,
      categoryId: leadBook.categoryId,
      userInterests,
    });
  }, [leadBook, userInterests]);
  const leadScenario = leadScenarios[0] ?? null;

  const leadBookStatus = useMemo<BookImportStatus | null>(() => {
    if (!leadBook) return null;
    return findBookImportStatusForCatalogBook(leadBook, activeSourceId);
  }, [
    leadBook,
    activeSourceId,
    knowledgeItems,
    bookShelf,
    findBookImportStatusForCatalogBook,
  ]);

  // 「选一本，开口聊」精选书封批次（跳过 leadBook 避免重复）
  const featuredCandidates = useMemo<BookSourceBookItem[]>(() => {
    if (!leadBook) return rankedFeaturedPool;
    return rankedFeaturedPool.filter((b) => b.id !== leadBook.id);
  }, [rankedFeaturedPool, leadBook]);

  const featuredBatchBooks = useMemo<BookSourceBookItem[]>(() => {
    if (featuredCandidates.length === 0) return [];
    const size = Math.min(featuredGridBatchSize, featuredCandidates.length);
    const totalBatches = Math.max(
      1,
      Math.ceil(featuredCandidates.length / size)
    );
    const safeBatch = featuredBatchIndex % totalBatches;
    const start = safeBatch * size;
    const picked = featuredCandidates.slice(start, start + size);
    if (picked.length < size && featuredCandidates.length > size) {
      return [
        ...picked,
        ...featuredCandidates.slice(0, size - picked.length),
      ];
    }
    return picked;
  }, [featuredCandidates, featuredBatchIndex, featuredGridBatchSize]);

  const featuredBookRows = useMemo(
    () => chunkIntoRows(featuredBatchBooks, gridColumns),
    [featuredBatchBooks, gridColumns]
  );

  // 「浏览全部 520 本」展开后的书目
  const browseAllBooks = useMemo(
    () =>
      browseAllExpanded
        ? rankedFeaturedPool.slice(0, browseAllVisibleCount)
        : [],
    [browseAllExpanded, rankedFeaturedPool, browseAllVisibleCount]
  );
  const browseAllRows = useMemo(
    () => chunkIntoRows(browseAllBooks, gridColumns),
    [browseAllBooks, gridColumns]
  );

  // 当前分类的书目列表
  const activeCategoryBooks = useMemo<BookSourceBookItem[]>(() => {
    if (!activeCatalog || !activeCategory) return [];
    const inCat = activeCatalog.books.filter(
      (b) => b.categoryId === activeCategory.id
    );
    return userInterests.length > 0
      ? rankBooksByInterests(inCat, userInterests)
      : inCat;
  }, [activeCatalog, activeCategory, userInterests]);

  const visibleCategoryBooks = useMemo(
    () => activeCategoryBooks.slice(0, categoryVisibleCount),
    [activeCategoryBooks, categoryVisibleCount]
  );
  const categoryBookRows = useMemo(
    () => chunkIntoRows(visibleCategoryBooks, gridColumns),
    [visibleCategoryBooks, gridColumns]
  );
  const remainingCategoryCount = Math.max(
    0,
    activeCategoryBooks.length - visibleCategoryBooks.length
  );

  // 分类视图「从一个场景开始」（细分分类如 08-investing 优先专属情景，绝不混入心理学/职场泛模板）
  const categoryScenariosPool = useMemo<DialogueScenarioTemplate[]>(() => {
    if (!activeCategory) return [];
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
  }, [activeCategory, userInterests]);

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
        ...categoryScenariosPool.slice(0, Math.min(batchSize, categoryScenariosPool.length) - slice.length),
      ];
    }
    return slice;
  }, [categoryScenariosPool, scenarioBatchIndex]);

  // 搜索 Sheet 过滤结果
  const searchResults = useMemo<BookSourceBookItem[]>(() => {
    if (!activeCatalog) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return rankedFeaturedPool.slice(0, 12);
    }
    return activeCatalog.books.filter((book) => {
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
  }, [activeCatalog, searchQuery, rankedFeaturedPool, categoryLabelMap]);

  // 当前可见书目集合（供私源封面按需鉴权缓存加载与「能练什么」文案缓存共用）
  const visibleCatalogBooks = useMemo<BookSourceBookItem[]>(() => {
    const map = new Map<string, BookSourceBookItem>();
    const add = (book: BookSourceBookItem | null | undefined) => {
      if (book && !map.has(book.id)) {
        map.set(book.id, book);
      }
    };
    add(selectedBook);
    if (activeTabId === FEATURED_TAB_ID) {
      add(leadBook);
      featuredBatchBooks.forEach(add);
      browseAllBooks.forEach(add);
    } else {
      visibleCategoryBooks.forEach(add);
    }
    if (searchOpen) {
      searchResults.slice(0, SEARCH_RESULT_LIMIT).forEach(add);
    }
    return Array.from(map.values());
  }, [
    activeTabId,
    leadBook,
    featuredBatchBooks,
    browseAllBooks,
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

  // 当前选中详情书的入架状态与情景
  const selectedBookStatus = useMemo<BookImportStatus | null>(() => {
    if (!selectedBook) return null;
    return findBookImportStatusForCatalogBook(selectedBook, activeSourceId);
  }, [
    selectedBook,
    activeSourceId,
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
    if (!selectedBook || !activeSourceId || !selectedBookImportedId) {
      return null;
    }
    return getBookStructureUpgradeHint(activeSourceId, selectedBook);
  }, [
    selectedBook,
    activeSourceId,
    selectedBookImportedId,
    bookShelf,
    knowledgeItems,
    getBookStructureUpgradeHint,
  ]);

  const openBookDetail = (book: BookSourceBookItem) => {
    setSelectedBook(book);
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
    setDetailError(null);
    setDetailReadyBookId(null);
    setUpgradeFeedback(null);
    setRetryingPrivateCover(false);
    resetBookSourceDownloadStage();
  };

  const guides = useMemo(() => rankBooksByInterests(
    bookShelf.filter(b => b.source === 'builtin'), userInterests
  ), [bookShelf, userInterests]);

  const openGuideCall = async (book: EnhancedBookShelfItem) => {
    try {
      const picked = pickFirstContentCardForBook(book, {
        readingProgress: readingProgressByBook[book.id] ?? null,
        preferReadingProgress: true,
      });
      await selectDialogueBookTarget({
        bookId: book.id, bookTitle: book.title,
        cardId: picked.cardId, chapterId: picked.chapterId, chapterTitle: picked.chapterTitle,
      });
      setGuideSearch(false);
      router.navigate('/(tabs)?channel=voice' as Href);
    } catch {
      showToast('这本书还没有可用的练习内容，请换一本重试。', 'error');
    }
  };

  const handleOpenBookReader = (bookId: string) => {
    setSelectedBook(null);
    setDetailReadyBookId(null);
    setUpgradeFeedback(null);
    router.push(`/book/${encodeURIComponent(bookId)}` as Href);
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

  // 动作 1：加入书架（与「用这本对话」共用唯一统一入口 importBookFromBookSource，确保章节/小节/维度/封面/权限 100% 一致）
  const handleAddSelectedBookToShelf = async (openAfterImport = false) => {
    if (
      !selectedBook ||
      !resolvedActiveSource ||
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
        sourceId: resolvedActiveSource.id,
        book: selectedBook,
      });
      if (!imported.ok || !imported.bookId) {
        setDetailError(
          imported.message ||
            useAppStore.getState().bookSourceError ||
            `加入《${selectedBook.title}》到书架失败，请检查网络或稍后重试。`
        );
        return;
      }

      if (openAfterImport) {
        handleOpenBookReader(imported.bookId);
        return;
      }
      setDetailReadyBookId(imported.bookId);
      showToast(
        `《${imported.bookTitle || selectedBook.title}》已加入书架`,
        'success'
      );
    } catch (err) {
      setDetailError(
        err instanceof Error
          ? err.message
          : '加入书架失败，请稍后重试或换一本书。'
      );
    } finally {
      setAddingToShelf(false);
    }
  };

  // 动作 2：用这本对话（主 CTA，始终下载/使用书城原书并锁定当前预告场景，绝不误跳去同名自建笔记或漂移场景）
  const handleStartDialogueWithBook = async (
    book: BookSourceBookItem,
    scenario?: DialogueScenarioTemplate | null
  ) => {
    if (
      !activeSourceId ||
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
        activeSourceId,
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
    if (
      !selectedBook ||
      !activeSourceId ||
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
        sourceId: activeSourceId,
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
    if (
      !selectedBook ||
      !activeSourceId ||
      !isPrivateAuthSource ||
      retryingPrivateCover
    ) {
      return;
    }
    const cacheKey = `${activeSourceId}:${selectedBook.id.trim()}`;
    if (privateCoverInFlightRef.current.has(cacheKey)) {
      return;
    }
    const currentSignature = privateCoverSourceSignature;
    privateCoverInFlightRef.current.add(cacheKey);
    setRetryingPrivateCover(true);
    try {
      const uri = await resolvePrivateBookCover(activeSourceId, selectedBook, {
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
    keyPrefix: string,
    animateStagger = false
  ) => {
    const gridBody = (
      <View style={styles.coverGridStack}>
        {rows.map((row, rowIdx) => (
          <View
            key={`${keyPrefix}-row-${rowIdx}`}
            style={[
              styles.coverGridRow,
              isCompact && styles.coverGridRowCompact,
            ]}
          >
            {row.map((book, colIdx) => {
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
              const isImportedOriginal = Boolean(importStatus.importedBookId);
              const topScenario = primaryScenarioByBookId.get(book.id) ?? null;
              const itemIndex = rowIdx * gridColumns + colIdx;
              const staggerDelayMs = Math.min(itemIndex, 8) * 42;
              const webCardAttrs =
                Platform.OS === 'web'
                  ? ({
                      dataSet: {
                        dawnBookCard: '1',
                        ...(animateStagger && !reduceMotion
                          ? { dawnStagger: '1' }
                          : {}),
                      },
                    } as Record<string, unknown>)
                  : {};

              return (
                <Pressable
                  key={`${book.id}-${animateStagger ? gridAnimEpoch : 0}`}
                  {...webCardAttrs}
                  onPress={() => openBookDetail(book)}
                  accessibilityRole="button"
                  accessibilityLabel={`查看《${book.title}》${book.author ? `，作者 ${book.author}` : ''}${topScenario ? `，可练：${topScenario.tag}` : ''}`}
                  style={({ pressed }) => [
                    styles.coverGridCell,
                    Platform.OS === 'web' && animateStagger && !reduceMotion
                      ? ({
                          animationDelay: `${staggerDelayMs}ms`,
                        } as unknown as ViewStyle)
                      : null,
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

    if (!animateStagger) return gridBody;

    return (
      <Animated.View
        style={{
          opacity: gridSwapOpacity,
          transform: [{ translateY: gridSwapTranslateY }],
        }}
      >
        {gridBody}
      </Animated.View>
    );
  };

  const selectedBookCoverColor = selectedBook
    ? resolveDimensionCoverColor(selectedBook.dimension, selectedBook.coverColor)
    : BOOK_COVER_PALETTE[0]!.coverColor;
  const selectedBookCoverAccent = resolveCoverAccentForColor(
    selectedBookCoverColor
  );
  const selectedBookCoverUri = selectedBook
    ? resolveCoverUri(selectedBook)
    : null;
  const selectedBookCanRetryPrivateCover = Boolean(
    selectedBook &&
      activeSourceId &&
      isPrivateAuthSource &&
      !selectedBookCoverUri &&
      getCoverUriForCatalogBook(activeSourceId, selectedBook)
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
  const shuffleSpinDeg = shuffleSpinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });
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
          safeEdges={isWide ? ['left', 'right'] : ['top', 'left', 'right']}
          style={styles.shellBg}
          contentContainerStyle={styles.shellContent}
        >
          {/* 1. 2A1 朝霞画廊顶部栏：「书城」宋体主标 + 书目计数轻胶囊 + 搜索圆钮 */}
          <View style={[styles.topBar, isWide && styles.topBarWide]}>
            <View style={styles.topBarTitleGroup}>
              <Text
                {...DAWN_SERIF_WEB_ATTR}
                style={[
                  styles.pageTitle,
                  isWide && styles.pageTitleWide,
                ]}
                accessibilityRole="header"
              >
                书城
              </Text>
              {activeCatalog || guides.length ? (
                <View style={styles.bookCountPill}>
                  <Text style={styles.bookCountPillText}>
                    {activeCatalog ? `${activeCatalog.books.length} 本` : `${guides.length} 本精读`}
                  </Text>
                </View>
              ) : null}
            </View>

            <View style={styles.topBarRightActions}>
              {!browseAllExpanded && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={resolvedActiveSource ? '管理当前书源' : '添加书源'}
                  hitSlop={5}
                  style={({ pressed }) => [styles.topBackFeaturedBtn, pressed && styles.tactilePressed]}
                  onPress={() => router.push('/settings?section=books' as Href)}>
                  <Text style={styles.topBackFeaturedText}>{resolvedActiveSource ? '管理书源' : '＋ 书源'}</Text>
                </Pressable>
              )}
              {browseAllExpanded ? (
                <Pressable
                  onPress={() => setBrowseAllExpanded(false)}
                  accessibilityRole="button"
                  accessibilityLabel="返回精选"
                  style={({ pressed }) => [
                    styles.topBackFeaturedBtn,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  <BackIcon size={12} color={INK_GREEN} />
                  <Text style={styles.topBackFeaturedText}>精选</Text>
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => activeCatalog ? setSearchOpen(true) : setGuideSearch(prev => !prev)}
                accessibilityRole="button"
                accessibilityLabel="搜索书城"
                style={({ pressed }) => [
                  styles.searchCircleBtn,
                  pressed && styles.tactilePressed,
                ]}
              >
                <SearchIcon size={15} color="#3A433E" />
              </Pressable>
            </View>
          </View>

          {/* 1B. 2A1 精修轻薄丝绒续聊带（暖橙呼吸微点 + 迷你精装封面 + 继续聊） */}
          {lastResumeInfo ? (
            <View style={styles.resumeStripCard}>
              <View style={styles.resumeMainRow}>
                {lastResumeInfo.book.source === 'builtin' && guideArt(lastResumeInfo.book.title) ?
                  <Image source={guideArt(lastResumeInfo.book.title)} resizeMode="cover" accessible={false}
                    style={{ width: 26, height: 36, borderRadius: 3 }}/> :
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
                />}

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

          {/* 2. 分类胶囊条：精选 + 8 大分类（展开全库时自动隐藏让屏更清透） */}
          {categories.length > 0 && !browseAllExpanded ? (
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
                  activeTabId === FEATURED_TAB_ID && styles.categoryPillActive,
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
                  精选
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
                      active && styles.categoryPillActive,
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

          {/* 3. 主体内容区：加载态 / 空书源态 / 精选视图 / 分类视图 */}
          {!activeCatalog ? (
            bookSourceLoading ? (
              <PaperCard style={styles.stateCard}>
                <ActivityIndicator size="small" color={INK_GREEN} />
                <Text {...DAWN_SERIF_WEB_ATTR} style={styles.stateTitle}>
                  正在整理书架与封面…
                </Text>
                <Text style={styles.stateSub}>
                  稍等片刻，真实书封与分类书目即将呈现。
                </Text>
              </PaperCard>
            ) : (
              <View style={{gap: 16}}>
                {resolvedActiveSource ? (
                  <View style={{flexDirection:'row', gap:12, alignItems:'center'}}>
                    <Text style={{flex:1, color:'#655042', lineHeight:21}}>书源暂时无法连接，先看看精读讲解。</Text>
                    <Pressable accessibilityRole="button" hitSlop={10}
                      onPress={() => { if (activeSourceId) void loadBookSourceCatalog(activeSourceId, {forceRefresh:true}); }}>
                      <Text style={{color:INK_GREEN, fontWeight:'700'}}>重新加载</Text>
                    </Pressable>
                  </View>
                ) : null}
                <GuideShelf books={guides} searching={guideSearch} onCloseSearch={() => setGuideSearch(false)}
                  onChoose={book => void openGuideCall(book)}
                  onRead={handleOpenBookReader} onSettings={() => router.push('/settings?section=books' as Href)} />
              </View>
            )
          ) : activeTabId === FEATURED_TAB_ID ? (
            <View style={styles.mainStack}>
              {leadBook && !browseAllExpanded ? (
                <BookSpotlight
                  title={leadBook.title}
                  eyebrow={'为你推荐　/　' + (categoryLabelMap.get(leadBook.categoryId) ??
                    DIMENSION_META[leadBook.dimension].label)}
                  blurb={leadScenario?.practiceGoal}
                  meta={leadScenario ? '练习 · ' + leadScenario.tag : leadBook.author || '打开书籍，挑一节开始'}
                  talkLabel={'立即用《' + leadBook.title + '》去聊'}
                  readLabel={'查看《' + leadBook.title + '》详情'}
                  coverLabel={'推荐书目：《' + leadBook.title + '》'}
                  onRead={() => openBookDetail(leadBook)}
                  onTalk={() => void handleStartDialogueWithBook(leadBook, leadScenario)}
                  action="详情" busy={startingDialogue}
                  customJacket
                  cover={
                    <Dawn3DBookCover
                      width={spotlightWidth} height={Math.round(spotlightWidth * 1.43)}
                      coverUri={resolveCoverUri(leadBook)}
                      coverColor={leadCoverColor}
                      coverAccent={resolveCoverAccentForColor(leadCoverColor)}
                      title={leadBook.title} code={leadBook.code}
                      showRibbon={false} shelved={!!leadBookStatus?.importedBookId}
                    />
                  }
                />
              ) : null}

              {leadBook && !browseAllExpanded && featuredCandidates.length === 0 ? (
                <View style={styles.sectionBlock}>
                  <View style={styles.sectionTitleCopy}>
                    <Text {...DAWN_SERIF_WEB_ATTR} style={styles.sectionTitle}>挑个角度聊这本</Text>
                    <Text style={styles.sectionSub}>先看开场白，准备好再拨号</Text>
                  </View>
                  <View style={styles.scenarioStack}>
                    {leadScenarios.slice(0, 4).map(sc => (
                      <Pressable key={sc.id} disabled={startingDialogue}
                        accessibilityRole="button" accessibilityLabel={`围绕《${leadBook.title}》练习：${sc.promptLine1}`}
                        onPress={() => void handleStartDialogueWithBook(leadBook, sc)}
                        style={({pressed}) => [styles.scenarioCard, pressed && styles.tactilePressed]}>
                        <View style={styles.scenarioCardBody}>
                          <Text style={styles.scenarioTagLine}>{sc.tag} · {sc.role}</Text>
                          <Text style={styles.scenarioPrompt} numberOfLines={3}>{sc.promptLine1}</Text>
                        </View>
                        <View style={styles.scenarioGoPill}>
                          <MicIcon size={14} color={INK_GREEN} />
                          <Text style={styles.scenarioGoText}>开练</Text>
                        </View>
                      </Pressable>
                    ))}
                  </View>
                </View>
              ) : (
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionTitleCopy}>
                    <Text {...DAWN_SERIF_WEB_ATTR} style={styles.sectionTitle}>
                      {browseAllExpanded
                        ? `全部书库（${activeCatalog.books.length} 本）`
                        : '选一本，开口聊'}
                    </Text>
                    <Text style={styles.sectionSub} numberOfLines={1}>
                      {browseAllExpanded
                        ? '点击任意书封看场景并开聊'
                        : '打开书籍，挑一节开始朗读或对话'}
                    </Text>
                  </View>
                  {!browseAllExpanded ? (
                    <Pressable
                      onPress={handleShuffleFeatured}
                      accessibilityRole="button"
                      accessibilityLabel="换一组精选书目"
                      style={({ pressed }) => [
                        styles.shuffleBtn,
                        pressed && styles.tactilePressed,
                      ]}
                    >
                      <Animated.View
                        style={{ transform: [{ rotate: shuffleSpinDeg }] }}
                      >
                        <RefreshIcon size={11.5} color={INK_GREEN} />
                      </Animated.View>
                      <Text style={styles.shuffleBtnText}>换一组</Text>
                    </Pressable>
                  ) : null}
                </View>

                {browseAllExpanded ? (
                  <>
                    {renderBookGrid(browseAllRows, 'all', false)}
                    {browseAllVisibleCount < rankedFeaturedPool.length ? (
                      <Pressable
                        onPress={() =>
                          setBrowseAllVisibleCount(
                            (prev) => prev + ALL_BOOKS_PAGE_SIZE
                          )
                        }
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.loadMoreBtn,
                          pressed && styles.tactilePressed,
                        ]}
                      >
                        <Text style={styles.loadMoreText}>
                          加载更多（剩余{' '}
                          {rankedFeaturedPool.length - browseAllVisibleCount}{' '}
                          本）
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                ) : (
                  renderBookGrid(featuredBookRows, 'featured', true)
                )}

                {(browseAllExpanded || featuredCandidates.length > featuredBatchBooks.length) && <Pressable
                  onPress={() => {
                    if (browseAllExpanded) {
                      setBrowseAllExpanded(false);
                    } else {
                      setBrowseAllExpanded(true);
                      setBrowseAllVisibleCount(ALL_BOOKS_PAGE_SIZE);
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={
                    browseAllExpanded
                      ? '返回精选书廊'
                      : `浏览全部 ${activeCatalog.books.length} 本书`
                  }
                  style={({ pressed }) => [
                    styles.browseAllBar,
                    pressed && styles.tactilePressed,
                  ]}
                >
                  {browseAllExpanded ? (
                    <View style={styles.browseAllBarInner}>
                      <BackIcon size={12} color={INK_GREEN} />
                      <Text style={styles.browseAllBarText}>返回精选书廊</Text>
                    </View>
                  ) : (
                    <View style={styles.browseAllBarInner}>
                      <Text style={styles.browseAllBarText}>
                        浏览全部 {activeCatalog.books.length} 本
                      </Text>
                      <ChevronIcon size={12} color={INK_GREEN} />
                    </View>
                  )}
                </Pressable>}
              </View>
              )}
            </View>
          ) : (
            /* 分类视图：3 列精装书廊 + 「从一个场景开始」 */
            <View style={styles.mainStack}>
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionTitleCopy}>
                    <Text {...DAWN_SERIF_WEB_ATTR} style={styles.sectionTitle}>
                      {activeCategory?.label ?? '分类书目'}
                    </Text>
                    <Text style={styles.sectionSub} numberOfLines={1}>
                      共 {activeCategoryBooks.length} 本 · 点击看场景并开聊
                    </Text>
                  </View>
                </View>

                {renderBookGrid(categoryBookRows, `cat-${activeTabId}`, false)}

                {remainingCategoryCount > 0 ? (
                  <Pressable
                    onPress={() =>
                      setCategoryVisibleCount(
                        (prev) => prev + CATEGORY_PAGE_SIZE
                      )
                    }
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.loadMoreBtn,
                      pressed && styles.tactilePressed,
                    ]}
                  >
                    <Text style={styles.loadMoreText}>
                      加载更多（剩余 {remainingCategoryCount} 本）
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {/* 「从一个场景开始」丝绸轻卡 */}
              {visibleCategoryScenarios.length > 0 ? (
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
        </ScreenShell>
      </Animated.View>

      {/* 搜索书城 Sheet（2A1 胶囊搜索框 + 热搜快选标签 + 关键词高亮） */}
      <SheetModal
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        title="搜索书城"
        subtitle={
          activeCatalog
            ? `实时检索全部 ${activeCatalog.books.length} 本书`
            : '检索书城全部书目'
        }
      >
        <View style={styles.searchSheetBody}>
          <View style={styles.searchInputWrap}>
            <SearchIcon size={14} color={DAWN_SUBTLE} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="搜书名 / 作者 / 编号 / 场景…"
              placeholderTextColor="#8A928E"
              autoFocus={Platform.OS === 'web'}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {searchQuery.length > 0 ? (
              <Pressable
                onPress={() => setSearchQuery('')}
                accessibilityRole="button"
                accessibilityLabel="清空搜索词"
                style={styles.searchClearBtn}
              >
                <Text style={styles.searchClearText}>清空</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.quickTagsWrap}>
            {SEARCH_QUICK_TAGS.map((tag) => (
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

          {searchQuery.trim().length > 0 ? (
            <Text style={styles.searchCountHint}>
              找到 {searchResults.length} 本匹配书目
              {searchResults.length > SEARCH_RESULT_LIMIT
                ? `（展示前 ${SEARCH_RESULT_LIMIT} 本）`
                : ''}
            </Text>
          ) : null}

          {searchResults.length === 0 ? (
            <View style={styles.searchEmptyBox}>
              <Text style={styles.searchEmptyText}>
                没有找到与「{searchQuery.trim()}」相关的书，试试其他关键词。
              </Text>
            </View>
          ) : (
            <View style={styles.searchResultList}>
              {searchResults.slice(0, SEARCH_RESULT_LIMIT).map((book) => {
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
                const isImportedOriginal = Boolean(importStatus.importedBookId);
                const topScenario = primaryScenarioByBookId.get(book.id) ?? null;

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
                    <View style={styles.searchResultCopy}>
                      <View style={styles.searchResultTitleRow}>
                        <Text
                          {...DAWN_SERIF_WEB_ATTR}
                          style={styles.searchResultTitle}
                          numberOfLines={1}
                        >
                          《
                          {renderHighlightedText(
                            book.title,
                            searchQuery,
                            styles.searchHighlight
                          )}
                          》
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
                        {catLabel}
                        {topScenario ? ` · 练：${topScenario.tag}` : ''}
                      </Text>
                    </View>
                    <ChevronIcon size={13} color="#8A928E" />
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </SheetModal>

      {/* 选书详情 Sheet（2A1 朝霞画廊风格：顶部随书微光 + 3D 精装立体封 + 场景卡 + 4 阶段校验条 + 双按钮） */}
      <SheetModal
        visible={selectedBook !== null}
        onClose={closeBookDetail}
        title="图书详情"
      >
        {selectedBook ? (
          <View style={styles.detailBody}>
            {/* 顶部左 3D 精装封 + 右侧唯一书名、作者、状态标签 */}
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

                  {selectedBookCanRetryPrivateCover ? (
                    <Pressable
                      onPress={() => void handleRetryPrivateCover()}
                      disabled={retryingPrivateCover}
                      accessibilityRole="button"
                      accessibilityLabel="重试加载私有书源封面"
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
                    {...DAWN_SERIF_WEB_ATTR}
                    style={styles.detailBookTitle}
                    numberOfLines={2}
                  >
                    《{selectedBook.title}》
                  </Text>
                  <Text style={styles.detailBookAuthor} numberOfLines={1}>
                    {selectedBook.author ? `${selectedBook.author} · ` : ''}
                    {categoryLabelMap.get(selectedBook.categoryId) ??
                      DIMENSION_META[selectedBook.dimension].label}
                  </Text>

                  <View style={styles.detailBadgeRow}>
                    <View style={styles.detailMetaChip}>
                      <Text style={styles.detailMetaChipText}>
                        {typeof selectedBook.chapterCount === 'number' &&
                        selectedBook.chapterCount > 0
                          ? `${selectedBook.chapterCount} 章 · `
                          : ''}
                        {formatFileSize(selectedBook.sizeBytes)}
                      </Text>
                    </View>
                    <View
                      style={[
                        styles.detailStatusChip,
                        selectedBookImportedId
                          ? styles.detailStatusChipShelved
                          : styles.detailStatusChipCloud,
                      ]}
                    >
                      <Text
                        style={[
                          styles.detailStatusChipText,
                          selectedBookImportedId
                            ? styles.detailStatusChipTextShelved
                            : styles.detailStatusChipTextCloud,
                        ]}
                      >
                        {selectedBookImportedId
                          ? '已在书架'
                          : selectedBookHasPersonalConflict
                            ? '有同名笔记'
                            : '云端 EPUB'}
                      </Text>
                    </View>
                    {selectedBookStatus?.matchedBuiltinBookId ? (
                      <Pressable
                        onPress={() => {
                          const guideId =
                            selectedBookStatus.matchedBuiltinBookId;
                          if (guideId) {
                            handleOpenBookReader(guideId);
                          }
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="查看该书晴语内置原创精读"
                      >
                        <Badge label="晴语原创精读 ›" tone="warm" />
                      </Pressable>
                    ) : null}
                  </View>

                  {!selectedBookImportedId && (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="加入书架"
                      disabled={addingToShelf || startingDialogue || usingPersonalNote || upgradingStructure}
                      onPress={() => void handleAddSelectedBookToShelf()}
                      style={({ pressed }) => [styles.addToShelf, pressed && styles.tactilePressed]}>
                      <Text style={styles.addLabel}>{addingToShelf ? '正在下载…' : '＋ 加入书架'}</Text>
                    </Pressable>
                  )}
                  {selectedBook.description ? (
                    <Text style={styles.detailDesc} numberOfLines={2}>
                      {selectedBook.description}
                    </Text>
                  ) : null}
                </View>
              </View>
            </View>

            {/* 同名自建笔记与书城原书双入口（绝不遮蔽书城原书下载） */}
            {selectedBookHasPersonalConflict &&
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

            {/* 推荐实战场景 / 默认先练章节卡 */}
            {selectedBookFirstPractice ? (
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

            {/* 两个清晰独立的圆角主操作按钮 */}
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
                  selectedBookImportedId && styles.detailSecondaryPillBtnShelved,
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
                  {addingToShelf ? '下载中…' : selectedBookImportedId ? '去阅读' : '开始阅读'}
                </Text>
              </Pressable>
            </View>

            {/* 旧版 v5.0 目录结构升级提示（仅已入架且检测到旧版目录时出现） */}
            {selectedBookUpgradeHint?.needsUpgrade ? (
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

            {/* 失败明确提示，支持直接重试 */}
            {detailError ? (
              <View style={styles.detailErrorBox} accessibilityRole="alert">
                <Text style={styles.detailErrorText}>{detailError}</Text>
              </View>
            ) : null}

            {/* 中部：「可以这样练」具体情景 */}
            {selectedBookScenarios.length > 0 ? (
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
                <Text style={styles.techCollapseLabel}>图书信息与校验</Text>
                <Text style={styles.techCollapseToggle}>
                  {detailTechExpanded ? '收起' : '展开'}
                </Text>
              </Pressable>

              {detailTechExpanded ? (
                <View style={styles.techMetaGrid}>
                  <Text style={styles.techMetaLine}>
                    书目编号：{selectedBook.code || selectedBook.id}
                  </Text>
                  {selectedBook.year ? (
                    <Text style={styles.techMetaLine}>
                      出版年份：{selectedBook.year}
                    </Text>
                  ) : null}
                  {typeof selectedBook.chapterCount === 'number' &&
                  selectedBook.chapterCount > 0 ? (
                    <Text style={styles.techMetaLine}>
                      章节结构：约 {selectedBook.chapterCount} 章
                    </Text>
                  ) : null}
                  <Text style={styles.techMetaLine}>
                    文件格式：{selectedBook.format.toUpperCase()} ·{' '}
                    {formatFileSize(selectedBook.sizeBytes)}
                  </Text>
                  <Text style={styles.techMetaLine}>
                    完整性校验：
                    {selectedBook.sha256
                      ? `已启用 SHA-256（${selectedBook.sha256.slice(0, 12)}…）`
                      : '目录未附带 SHA-256 摘要'}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}
      </SheetModal>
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
  detailDesc: {
    fontSize: 11.5,
    color: DAWN_MUTED,
    lineHeight: 17,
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
});
