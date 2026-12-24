import { MIC_ACCESS_DENIED, requestForegroundMicrophone } from '../../src/platform/microphoneConsent';
import { copyTextToClipboard } from '../../src/platform/clipboard';
import { useCoverTransition } from '../../src/components/useCoverTransition';
import { ContentReport } from '../../src/components/ContentReport';
import { CallSummary } from '../../src/components/CallSummary';
import { isRealUserUtterance } from '../../src/application/voiceUseCases';
import { PracticeHistorySheet } from '../../src/components/PracticeHistorySheet';
import { InCallControls, InCallHeader, ReadingScript } from '../../src/components/InCall';
import { TextReferencePanel } from '../../src/components/TextReferencePanel';
import { textDelivery, type TextDelivery } from '../../src/application/textReference';
import { sanitizeTextForExternal } from '../../src/domain/knowledgeEngine';
import { sectionExcerpt } from '../../src/domain/readingText';
import { voiceScenarioForPreset, exerciseForRole, pickReadingExercise, type SpokenExercise } from '../../src/content/spokenExercises';
import { isComicBook } from '../../src/components/reader/comicManifest';
import { DEFAULT_FEATURED_LIVE_VOICE, getVoicePaletteEntry } from '../../src/content/voicePalette';
import { CallDock, CallHome, KeepCallAwake, ScopeSegmentedBar, type DockProps } from '../../src/components/CallHome';
import { GeminiSetupSheet } from '../../src/components/GeminiSetupSheet';
import { liveMeter } from '../../src/infrastructure/voice/liveMeter';
import { useLiveCaption } from '../../src/state/liveCaption';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Alert,
  AppState,
  BackHandler,
  Linking,
  Keyboard,
  Easing,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import {
  useFocusEffect,
  useLocalSearchParams,
  useRouter,
  type Href,
} from 'expo-router';
import Svg, {
  Circle,
  Defs,
  Line,
  Path,
  RadialGradient,
  Stop,
} from 'react-native-svg';
import {
  AdvisorCard,
  BackIcon,
  Badge,
  BookIcon,
  ChatIcon,
  CheckIcon,
  ClockIcon,
  GhostButton,
  KeyboardIcon,
  LinkBookIcon,
  LockIcon,
  MicIcon,
  MicOffIcon,
  PaperCard,
  PhoneOffIcon,
  PrimaryButton,
  RefreshIcon,
  ReviewCard,
  ScreenShell,
  SearchIcon,
  SecondaryButton,
  SettingsIcon,
  SheetModal,
  ShieldIcon,
  SoundWaveIcon,
  SourceQuoteSheet,
  SparkIcon,
  VoiceOrb,
  findSourceHighlightRange,
  useReduceMotion,
  useResponsiveLayout,
  type AdvisorReplyTier,
  type VoiceOrbState,
} from '../../src/components';
import {
  COACH_PRESETS,
  VOICE_COACH_PRESETS,
} from '../../src/content/coachPresets';
import {
  MAX_PROFILE_DRAFT_LENGTH,
  PROFILE_DRAFT_ALLOWED_FIELDS,
  type ProfileDraftField,
} from '../../src/domain/careEngine';
import {
  VOICE_CONVERSATION_TOPICS,
  formatKnowledgeCitationLabel,
  type TurnGroundingEvidenceKind,
} from '../../src/domain/voiceSessionEngine';
import type {
  KnowledgeItem,
  VoiceMode,
  VoiceSession,
  VoiceTransport,
} from '../../src/domain/types';
import { getOpenAIRealtimeVoiceLabel, isRealtimeVoiceTransport, OPENAI_REALTIME_PROVIDER_ID, OPENAI_REALTIME_TRANSPORT } from '../../src/domain/types';
import {
  BUILTIN_BOOKS,
  getScenariosForBook,
  rankBooksByInterests,
  useAppStore,
  type AppStoreState,
  type BookChapterSummary,
  type DialogueScenarioTemplate,
  type EnhancedBookShelfItem,
  type FavoriteReplyItem,
  type TurnGroundingCitation,
  type VoiceBookScope,
} from '../../src/state/useAppStore';
import { colors, dawnPalette, radius, resolveTouchHitSlop, typography, type AppSurfacePalette } from '../../src/theme/tokens';
import { useAppTheme } from '../../src/components/useAppTheme';

type SpeakChannel = 'voice' | 'text';
type QuietCoachTab = 'roleplay' | 'advisor';
type OnlineReviewPreviewData = Awaited<
  ReturnType<AppStoreState['getVoiceOnlineReviewPreview']>
>;

// 1A 朝霞书语 · Dawn Mist 视觉常量（仅保留非主题字体与默认回退色）
const DAWN_SERIF =
  Platform.OS === 'web' ? 'serif' : typography.fontFamily.serif;

const DAWN_WEB_STYLE_ID = 'lumitalk-dawn-serif-css';
function ensureWebDawnTypographyCss(): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head) return;
  if (doc.getElementById(DAWN_WEB_STYLE_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = DAWN_WEB_STYLE_ID;
  styleEl.textContent = `
[data-dawn-serif="1"] {
  font-family: "Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif !important;
}
`;
  doc.head.appendChild(styleEl);
}

const DAWN_SERIF_WEB_ATTR =
  Platform.OS === 'web'
    ? ({ dataSet: { dawnSerif: '1' } } as Record<string, unknown>)
    : {};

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

const PINE_GREEN = dawnPalette.pine;
const WARM_ORANGE = dawnPalette.warm;

interface SourceQuoteTarget {
  cardId: string;
  cardTitle: string;
  bookId: string | null;
  bookTitle: string | null;
  chapterId: string | null;
  chapterTitle: string | null;
  sectionLabel: string | null;
  rawSourceText: string | null;
  highlightExcerpt: string | null;
  summaryFallback: string | null;
}

const SCOPE_OPTIONS: readonly {
  readonly scope: VoiceBookScope;
  readonly shortLabel: string;
  readonly title: string;
  readonly desc: string;
}[] = [
  {
    scope: 'section_only',
    shortLabel: '仅用本节',
    title: '仅用本节',
    desc: '严格限定当前小节与选段，未提及会如实告知',
  },
  {
    scope: 'book_only',
    shortLabel: '仅用本书',
    title: '仅用本书',
    desc: '可关联当前这本书的其他章节，不串到别的书',
  },
  {
    scope: 'all',
    shortLabel: '全库跨书',
    title: '允许跨书',
    desc: '可参考你书架与知识库中全部公开内容',
  },
];

const ADVISOR_INTENTS = [
  '自然推进',
  '轻松破冰',
  '表达关怀',
  '温和设边界',
] as const;

const PROFILE_FIELD_LABELS: Record<ProfileDraftField, string> = {
  relationship: '关系',
  likes: '喜好',
  dislikesTaboos: '忌口与避雷',
  careDetails: '贴心细节',
  recentEvents: '近期动态',
};

const REPLAY_WAVE_HEIGHTS = [7, 13, 9, 16, 11, 15, 8, 13, 7] as const;

function isVoiceModeParam(value: string | undefined): value is VoiceMode {
  return value === 'kb_rag' || value === 'doc_quiz' || value === 'free_talk';
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getScopeShortLabel(scope: VoiceBookScope): string {
  if (scope === 'section_only') return '仅用本节';
  if (scope === 'book_only') return '仅用本书';
  return '全库跨书';
}

function hasBodyNotFoundNotice(bodyText: string): boolean {
  const normalized = bodyText.trim();
  if (!normalized) return false;
  return /(?:暂未提到|未提到(?:该|相关|这个|这方面)?内容|没有提到|未找到(?:该|相关)?内容|未在当前范围(?:内)?找到|超出当前(?:依据)?范围|不在当前(?:依据)?范围|当前范围(?:内)?(?:暂)?未(?:提到|找到|覆盖|包含))/.test(
    normalized
  );
}

function splitCoachUtteranceDisplay(
  rawText: string,
  explicitTip?: string | null
): { body: string; tip: string } {
  let cleaned = rawText
    .replace(/^[（(]\s*扮演\s*[:：][^）)]+[）)]\s*/u, '')
    .trim();

  // 去掉已由下方「依据《书名》」折叠行和顶部「复盘」按钮承载的重复元信息行
  cleaned = cleaned
    .replace(/\n*📖\s*关联知识\s*[:：][^\n]*/gu, '')
    .replace(/\n*🎙️\s*我们可以顺着这个节奏[^\n]*/gu, '')
    .trim();

  let inlineTip = '';
  const tipLineMatch = cleaned.match(
    /(?:^|\n+|\s+)(?:建议|点评|教练建议|教练点评)\s*[:：]\s*([^\n]+)/u
  );
  if (tipLineMatch && typeof tipLineMatch.index === 'number') {
    const before = cleaned.slice(0, tipLineMatch.index).trim();
    const after = cleaned
      .slice(tipLineMatch.index + tipLineMatch[0].length)
      .trim();
    const extracted = tipLineMatch[1]?.trim() ?? '';
    if (before.length > 0 && extracted.length > 0) {
      cleaned = after ? `${before}\n${after}` : before;
      inlineTip = extracted;
    }
  }

  const tip = inlineTip || explicitTip?.trim() || '';

  return {
    body: cleaned || rawText.trim(),
    tip,
  };
}

function getDifficultyLabel(
  difficulty: DialogueScenarioTemplate['difficulty']
): string {
  if (difficulty === 'gentle') return '温和起步';
  if (difficulty === 'challenging') return '高阶挑战';
  return '真实还原';
}

function formatBookCitationTag(
  item: Pick<KnowledgeItem, 'title' | 'bookTitle' | 'chapterTitle'>
): string {
  if (item.bookTitle?.trim()) {
    return formatKnowledgeCitationLabel(item);
  }
  return `出处：《${item.title}》`;
}

function formatCardCitationTitleWithoutGuillemets(
  item: Pick<KnowledgeItem, 'title' | 'bookTitle' | 'chapterTitle'>
): string {
  const bookTitle = item.bookTitle?.trim() ?? '';
  const chapterTitle = item.chapterTitle?.trim() ?? '';
  const title = item.title.trim();
  if (bookTitle && chapterTitle) {
    return `${bookTitle} · ${chapterTitle} · ${title}`;
  }
  if (bookTitle) {
    return `${bookTitle} · ${title}`;
  }
  return title;
}

function resolveBestHighlightExcerpt(
  rawSourceText: string | null | undefined,
  candidates: readonly (string | null | undefined)[]
): string | null {
  const nonEmpty = candidates
    .map((c) => c?.trim() ?? '')
    .filter((c) => c.length > 0);
  if (nonEmpty.length === 0) return null;
  if (rawSourceText?.trim()) {
    for (const candidate of nonEmpty) {
      if (findSourceHighlightRange(rawSourceText, candidate)) {
        return candidate;
      }
    }
  }
  return nonEmpty[0] ?? null;
}

function getVoiceErrorTitle(message: string, compact = false): string {
  if (/MIC_PERMISSION_DENIED|麦克风|microphone/i.test(message)) {
    return compact ? '未获麦克风权限' : '无法获取麦克风权限';
  }
  if (/VOICE_ENDPOINT_MISMATCH|协议|端点|API Key|密钥/i.test(message)) {
    return compact ? '语音端点未就绪' : '语音端点配置不兼容或未就绪';
  }
  return compact ? '语音连接异常' : '语音通道连接异常';
}

function getCompactVoiceErrorBody(message: string): string {
  if (/MIC_PERMISSION_DENIED|麦克风|microphone/i.test(message)) {
    return '请允许晴语使用麦克风，再点重新拨打。暂时不方便说话也可以打字。';
  }
  if (/VOICE_ENDPOINT_MISMATCH|协议|端点|API Key|密钥/i.test(message)) {
    return '请在语音设置中检查 Google 密钥、模型权限和服务地址。';
  }
  const cleaned = message.trim();
  if (cleaned.length <= 64) return cleaned;
  return `${cleaned.slice(0, 62)}…`;
}

function PlayPauseGlyph({
  playing,
  color = '#FFFFFF',
}: {
  playing: boolean;
  color?: string;
}): React.JSX.Element {
  if (playing) {
    return (
      <View style={helperStyles.pauseGlyphWrap}>
        <View style={[helperStyles.pauseGlyphBar, { backgroundColor: color }]} />
        <View style={[helperStyles.pauseGlyphBar, { backgroundColor: color }]} />
      </View>
    );
  }
  return (
    <View style={[helperStyles.playGlyphTriangle, { borderLeftColor: color }]} />
  );
}

function AudioReplayWaveBars({
  active,
  tone = 'sage',
}: {
  active: boolean;
  tone?: 'sage' | 'warm';
}): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const activeColor = tone === 'warm' ? palette.warm : palette.pine;
  const idleColor = tone === 'warm'
    ? (isDark ? 'rgba(255, 138, 76, 0.34)' : '#E5BE9E')
    : (isDark ? 'rgba(76, 224, 168, 0.32)' : '#B7CFBE');
  return (
    <View style={helperStyles.replayWaveRow} pointerEvents="none">
      {REPLAY_WAVE_HEIGHTS.map((height, idx) => (
        <View
          key={`wave-${idx}`}
          style={[
            helperStyles.replayWaveBar,
            {
              height,
              backgroundColor: active
                ? idx % 2 === 0
                  ? activeColor
                  : palette.warm
                : idleColor,
            },
          ]}
        />
      ))}
    </View>
  );
}

function AutoSpeakIcon({
  enabled,
  size = 13,
  color = PINE_GREEN,
}: {
  enabled: boolean;
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M11 5L6 9H3v6h3l5 4V5z"
        stroke={color}
        strokeWidth={2.1}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {enabled ? (
        <>
          <Path
            d="M15.54 8.46a5 5 0 0 1 0 7.07"
            stroke={color}
            strokeWidth={2.1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M18.36 5.64a9 9 0 0 1 0 12.73"
            stroke={color}
            strokeWidth={2.1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <Line
            x1="22"
            y1="9"
            x2="16"
            y2="15"
            stroke={color}
            strokeWidth={2.1}
            strokeLinecap="round"
          />
          <Line
            x1="16"
            y1="9"
            x2="22"
            y2="15"
            stroke={color}
            strokeWidth={2.1}
            strokeLinecap="round"
          />
        </>
      )}
    </Svg>
  );
}

function splitMiniBookTitle(rawTitle: string): [string, string] {
  const clean = rawTitle
    .replace(/[《》「」『』()（）·・:\s]+/g, '')
    .trim();
  if (!clean) return ['晴语', '精选'];
  if (clean.length <= 3) return [clean, ''];
  if (clean.length <= 6) {
    const mid = Math.ceil(clean.length / 2);
    return [clean.slice(0, mid), clean.slice(mid)];
  }
  return [clean.slice(0, 3), clean.slice(3, 6)];
}

function DawnMiniBookCover({
  coverUri,
  coverColor = '#195E47',
  title,
  localOnly = false,
  compact = false,
}: {
  guide?: boolean;
  coverUri?: string | null;
  coverColor?: string;
  title: string;
  localOnly?: boolean;
  compact?: boolean;
}): React.JSX.Element {
  const uri = coverUri?.trim() || '';
  const { imageLoaded, imageFailed, imageOpacity, onLoad, onError } = useCoverTransition(uri);
  const showImage = Boolean(uri) && !imageFailed;
  const [lineA, lineB] = splitMiniBookTitle(title);
  const webTiltStyle =
    Platform.OS === 'web'
      ? ({
          transform: 'perspective(360px) rotateY(-11deg) rotateX(1.5deg)',
        } as Record<string, unknown>)
      : null;
  const webFaceStyle =
    Platform.OS === 'web'
      ? ({
          boxShadow:
            '-5px 9px 16px rgba(0, 0, 0, 0.17), 1px 2px 4px rgba(0, 0, 0, 0.09), inset 3px 0 6px rgba(0, 0, 0, 0.28), inset 4px 0 1px rgba(255, 255, 255, 0.24)',
          ...(!showImage
            ? {
                backgroundImage:
                  'linear-gradient(150deg, rgba(255,255,255,0.16) 0%, rgba(0,0,0,0.08) 58%, rgba(0,0,0,0.34) 100%)',
              }
            : null),
        } as Record<string, unknown>)
      : null;
  const webPageEdgeStyle =
    Platform.OS === 'web'
      ? ({
          backgroundImage:
            'repeating-linear-gradient(180deg, #F6F0E6 0px, #F6F0E6 1px, #DFD5C5 1px, #DFD5C5 2px)',
          boxShadow: '1.5px 1.5px 3px rgba(0, 0, 0, 0.14)',
        } as Record<string, unknown>)
      : null;
  const webSheenStyle =
    Platform.OS === 'web'
      ? ({
          backgroundImage:
            'linear-gradient(125deg, rgba(255,255,255,0.24) 0%, rgba(255,255,255,0.02) 40%, rgba(0,0,0,0.14) 100%)',
        } as Record<string, unknown>)
      : null;
  const webRibbonStyle =
    Platform.OS === 'web'
      ? ({
          backgroundImage: 'linear-gradient(180deg, #ECC078 0%, #B87B28 100%)',
          clipPath: 'polygon(0 0, 100% 0, 100% 100%, 50% 72%, 0 100%)',
        } as Record<string, unknown>)
      : null;

  return (
    <View
      style={[
        helperStyles.miniBookOuter,
        compact && helperStyles.miniBookOuterCompact,
        webTiltStyle,
      ]}
    >
      <View
        style={[helperStyles.miniBookPageEdge, webPageEdgeStyle]}
        pointerEvents="none"
      />
      <View
        style={[
          helperStyles.miniBookFace,
          compact && helperStyles.miniBookFaceCompact,
          { backgroundColor: coverColor },
          webFaceStyle,
        ]}
      >
        {!showImage || !imageLoaded ? (
          <View style={helperStyles.miniBookLinenInner}>
            <View style={helperStyles.miniBookGoldRule} />
            <View style={helperStyles.miniBookTitleStack}>
              <Text
                {...DAWN_SERIF_WEB_ATTR}
                style={helperStyles.miniBookTitleLine}
                numberOfLines={1}
              >
                {lineA}
              </Text>
              {lineB ? (
                <Text
                  {...DAWN_SERIF_WEB_ATTR}
                  style={helperStyles.miniBookTitleLine}
                  numberOfLines={1}
                >
                  {lineB}
                </Text>
              ) : null}
            </View>
            <Text style={helperStyles.miniBookFooterMark} numberOfLines={1}>
              {localOnly ? '本机' : '书架'}
            </Text>
          </View>
        ) : null}
        {showImage ? (
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: coverColor, opacity: imageOpacity }]}
          >
            <Image
              source={{ uri }}
              style={helperStyles.miniBookImg}
              resizeMode="cover"
              fadeDuration={0}
              onLoad={onLoad}
              onError={onError}
            />
          </Animated.View>
        ) : null}
        <View style={helperStyles.miniBookSpineShade} pointerEvents="none" />
        <View style={helperStyles.miniBookSpineHighlight} pointerEvents="none" />
        {webSheenStyle ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, webSheenStyle]}
          />
        ) : null}
      </View>
      <View
        style={[helperStyles.miniBookRibbon, webRibbonStyle]}
        pointerEvents="none"
      />
    </View>
  );
}

function CoachFavoriteHeartButton({
  active,
  reduceMotion,
  onPress,
}: {
  active: boolean;
  reduceMotion: boolean;
  onPress: () => void;
}): React.JSX.Element {
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const sparkScale = useRef(new Animated.Value(0.5)).current;
  const sparkOpacity = useRef(new Animated.Value(0)).current;
  const prevActiveRef = useRef(active);

  useEffect(() => {
    if (active && !prevActiveRef.current && !reduceMotion) {
      scaleAnim.stopAnimation();
      sparkScale.stopAnimation();
      sparkOpacity.stopAnimation();
      scaleAnim.setValue(0.84);
      sparkScale.setValue(0.5);
      sparkOpacity.setValue(0.9);
      Animated.parallel([
        Animated.sequence([
          Animated.spring(scaleAnim, {
            toValue: 1.42,
            damping: 10,
            stiffness: 380,
            mass: 0.6,
            useNativeDriver: Platform.OS !== 'web',
          }),
          Animated.spring(scaleAnim, {
            toValue: 1,
            damping: 14,
            stiffness: 260,
            mass: 0.7,
            useNativeDriver: Platform.OS !== 'web',
          }),
        ]),
        Animated.timing(sparkScale, {
          toValue: 2.0,
          duration: 460,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(sparkOpacity, {
          toValue: 0,
          duration: 460,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]).start();
    }
    prevActiveRef.current = active;
  }, [active, reduceMotion, scaleAnim, sparkOpacity, sparkScale]);

  const { palette, isDark } = useAppTheme();

  return (
    <Pressable
      onPress={onPress}
      hitSlop={resolveTouchHitSlop(28)}
      accessibilityRole="button"
      accessibilityLabel={active ? '取消收藏该句' : '收藏该句'}
      style={({ pressed }) => [
        helperStyles.heartCircleBtn,
        {
          backgroundColor: active
            ? (isDark ? 'rgba(255, 138, 76, 0.18)' : '#FDF0EB')
            : (isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(25, 40, 34, 0.06)'),
        },
        pressed && helperStyles.btnPressed,
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          helperStyles.heartSparkRing,
          {
            borderColor: isDark ? palette.warm : '#D65A31',
            opacity: sparkOpacity,
            transform: [{ scale: sparkScale }],
          },
        ]}
      />
      <Animated.View style={{ transform: [{ scale: scaleAnim }] }}>
        <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
          <Path
            d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"
            fill={active ? (isDark ? palette.warm : '#D65A31') : 'none'}
            stroke={active ? (isDark ? palette.warm : '#D65A31') : palette.muted}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Animated.View>
    </Pressable>
  );
}

function SendPaperPlaneIcon({
  size = 12,
  color = '#FFFFFF',
}: {
  size?: number;
  color?: string;
}): React.JSX.Element {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M22 2 11 13"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="m22 2-7 20-4-9-9-4Z"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

function AnimatedChevron({
  expanded,
  color,
  reduceMotion,
}: {
  expanded: boolean;
  color: string;
  reduceMotion: boolean;
}): React.JSX.Element {
  const rotAnim = useRef(new Animated.Value(expanded ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) {
      rotAnim.setValue(expanded ? 1 : 0);
      return;
    }
    Animated.spring(rotAnim, {
      toValue: expanded ? 1 : 0,
      damping: 18,
      stiffness: 260,
      mass: 0.72,
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [expanded, reduceMotion, rotAnim]);

  const rotate = rotAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '180deg'],
  });

  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <Svg width={12} height={12} viewBox="0 0 24 24" fill="none">
        <Path
          d="M6 9l6 6 6-6"
          stroke={color}
          strokeWidth={2.3}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </Animated.View>
  );
}

const silkGlassWeb =
  Platform.OS === 'web'
    ? ({
        backdropFilter: 'blur(22px)',
        WebkitBackdropFilter: 'blur(22px)',
        boxShadow:
          '0 8px 26px rgba(24, 36, 30, 0.045), 0 1px 2px rgba(24, 36, 30, 0.02)',
      } as Record<string, unknown>)
    : null;

function CurrentCaption({ initial, speaker }: { initial: boolean; speaker: string }) {
  const draft = useLiveCaption();
  const { palette, isDark } = useAppTheme();
  const primarySolid = isDark ? '#18755A' : palette.pine;
  if (!draft) {
    return initial ? (
      <View
        style={{
          padding: 16,
          borderRadius: 18,
          backgroundColor: palette.surfaceTranslucent,
          borderWidth: 1,
          borderColor: palette.hairline,
          gap: 6,
        }}
      >
        <Text style={{ fontSize: 12, fontWeight: '700', color: palette.warm }}>已接通</Text>
        <Text style={{ fontSize: 13, lineHeight: 20, color: palette.muted }}>
          直接开口就好，对话字幕会显示在这里。
        </Text>
      </View>
    ) : null;
  }
  const user = draft.role === 'user';
  return (
    <View
      accessibilityLiveRegion="none"
      style={[
        {
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderRadius: 18,
          borderWidth: 1,
          gap: 8,
        },
        user
          ? {
              alignSelf: 'flex-end',
              maxWidth: '85%',
              backgroundColor: primarySolid,
              borderColor: isDark ? palette.pineBorder : primarySolid,
              borderBottomRightRadius: 4,
            }
          : {
              alignSelf: 'flex-start',
              maxWidth: '92%',
              backgroundColor: palette.surfaceTranslucent,
              borderColor: palette.hairline,
              borderBottomLeftRadius: 4,
            },
      ]}
    >
      {!user && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ fontSize: 12, fontWeight: '600', color: palette.muted, flexShrink: 1 }} numberOfLines={1}>
            {speaker}
          </Text>
          <Text style={{ color: palette.pine, fontSize: 12, lineHeight: 18, fontWeight: '700' }}>
            ● 实时字幕
          </Text>
        </View>
      )}
      <Text style={{ fontSize: 16, lineHeight: 25, color: user ? '#FFFFFF' : palette.ink }}>
        {draft.text}
      </Text>
    </View>
  );
}

export default function SpeakScreen(): React.JSX.Element {
  const router = useRouter();
  const params = useLocalSearchParams<{
    channel?: string | string[];
    mode?: string | string[];
    kbId?: string | string[];
    cardId?: string | string[];
    fresh?: string | string[];
    bookId?: string | string[];
    bookTitle?: string | string[];
    chapterId?: string | string[];
    chapterTitle?: string | string[];
    fromPassage?: string | string[];
    openHistory?: string | string[];
  }>();

  const channelParam = Array.isArray(params.channel)
    ? params.channel[0]
    : params.channel;
  const modeParam = Array.isArray(params.mode) ? params.mode[0] : params.mode;
  const kbIdParam = Array.isArray(params.kbId) ? params.kbId[0] : params.kbId;
  const cardIdParam = Array.isArray(params.cardId)
    ? params.cardId[0]
    : params.cardId;
  const freshParam = Array.isArray(params.fresh)
    ? params.fresh[0]
    : params.fresh;
  const bookIdParam = Array.isArray(params.bookId)
    ? params.bookId[0]
    : params.bookId;
  const bookTitleParam = Array.isArray(params.bookTitle)
    ? params.bookTitle[0]
    : params.bookTitle;
  const chapterIdParam = Array.isArray(params.chapterId)
    ? params.chapterId[0]
    : params.chapterId;
  const chapterTitleParam = Array.isArray(params.chapterTitle)
    ? params.chapterTitle[0]
    : params.chapterTitle;
  const fromPassageParam = Array.isArray(params.fromPassage)
    ? params.fromPassage[0]
    : params.fromPassage;
  const openHistoryParam = Array.isArray(params.openHistory)
    ? params.openHistory[0]
    : params.openHistory;

  const lastHandledFreshRef = useRef<string | null>(null);
  const lastHandledBookRouteRef = useRef<string | null>(null);
  const lastHandledOpenHistoryRef = useRef<string | null>(null);
  const autoInitializedTargetRef = useRef(false);

  const { width, isWide, isCompact, horizontalPadding } = useResponsiveLayout();
  const { isDark: isObsidianTheme, palette: activePalette } = useAppTheme();
  const styles = useMemo(
    () => createSpeakStyles(activePalette, isObsidianTheme),
    [activePalette, isObsidianTheme]
  );
  const reduceMotion = useReduceMotion();
  const isNarrowPhone = width < 460;

  // ---- Store State ----
  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const bookShelf = useAppStore((s) => s.bookShelf);
  const readingProgressByBook = useAppStore((s) => s.readingProgressByBook);
  const selectedKnowledgeId = useAppStore((s) => s.selectedKnowledgeId);
  const careProfiles = useAppStore((s) => s.careProfiles);
  const activeEndpoint = useAppStore((s) => s.activeEndpoint);
  const activeEndpointHasApiKey = useAppStore((s) => s.activeEndpointHasApiKey);
  const voiceEndpoint = useAppStore((s) => s.voiceEndpoint);
  const channelDiagnostics = useAppStore((s) => s.channelDiagnostics);

  const voiceCapturePaused = useAppStore((s) => s.voiceCapturePaused);
  const voiceOrbStyle = useAppStore((s) => s.voiceOrbStyle);
  const interruptedVoiceSession = useAppStore((s) => s.interruptedVoiceSession);
  const voiceMode = useAppStore((s) => s.voiceMode);
  const voiceTopicId = useAppStore((s) => s.voiceTopicId);
  const voiceLiveCoachingEnabled = useAppStore(
    (s) => s.voiceLiveCoachingEnabled
  );
  const voiceBookId = useAppStore((s) => s.voiceBookId);
  const voiceBookTitle = useAppStore((s) => s.voiceBookTitle);
  const voiceChapterId = useAppStore((s) => s.voiceChapterId);
  const voiceChapterTitle = useAppStore((s) => s.voiceChapterTitle);
  const voiceBookScope = useAppStore((s) => s.voiceBookScope);
  const lastScopedBookTarget = useAppStore((s) => s.lastScopedBookTarget);
  const activePracticePassage = useAppStore((s) => s.activePracticePassage);
  const voiceSpeechCapability = useAppStore((s) => s.voiceSpeechCapability);
  const activeDialogueScenario = useAppStore((s) => s.activeDialogueScenario);
  const userInterests = useAppStore((s) => s.userInterests);
  const voiceQuietTextMode = useAppStore((s) => s.voiceQuietTextMode);
  const voiceStatus = useAppStore((s) => s.voiceStatus);
  const voiceTransport = useAppStore((s) => s.voiceTransport);
  const voiceIsDemo = useAppStore((s) => s.voiceIsDemo);
  const voiceMuted = useAppStore((s) => s.voiceMuted);
  const autoSpeakReplies = useAppStore(
    (s) => s.voicePreferences.autoSpeakReplies ?? true
  );
  const voiceMicActive = useAppStore((s) => s.voiceMicActive);
  const voiceDurationSec = useAppStore((s) => s.voiceDurationSec);
  const voiceErrorMessage = useAppStore((s) => s.voiceErrorMessage);
  const activeVoiceSessionId = useAppStore((s) => s.activeVoiceSessionId);
  const voiceTranscript = useAppStore((s) => s.voiceTranscript);
  const voiceCitedKnowledgeIds = useAppStore((s) => s.voiceCitedKnowledgeIds);
  const voiceProsody = useAppStore((s) => s.voiceProsody);
  const lastVoiceReview = useAppStore((s) => s.lastVoiceReview);
  const voiceForcedOfflineForLocalOnly = useAppStore(
    (s) => s.voiceForcedOfflineForLocalOnly
  );
  const voiceLocalOnlyNotice = useAppStore((s) => s.voiceLocalOnlyNotice);
  const isHoldRecording = useAppStore((s) => s.isHoldRecording);
  const holdRecordingSec = useAppStore((s) => s.holdRecordingSec);
  const holdInterimTranscript = useAppStore((s) => s.holdInterimTranscript);
  const storeVoiceSubmitting = useAppStore((s) => s.voiceSubmitting);
  const pendingVoiceClip = useAppStore((s) => s.pendingVoiceClip);
  const playingAudioKey = useAppStore((s) => s.playingAudioKey);
  const isPlayingFullSession = useAppStore((s) => s.isPlayingFullSession);
  const fullSessionPlayingIndex = useAppStore((s) => s.fullSessionPlayingIndex);

  const favoriteReplies = useAppStore((s) => s.favoriteReplies);
  const roleplayLoading = useAppStore((s) => s.roleplayLoading);
  const advisorLoading = useAppStore((s) => s.advisorLoading);
  const advisorProfileId = useAppStore((s) => s.advisorProfileId);
  const advisorSelectedFields = useAppStore((s) => s.advisorSelectedFields);
  const lastAdvisorResult = useAppStore((s) => s.lastAdvisorResult);
  const lastAdvisorSnippets = useAppStore((s) => s.lastAdvisorSnippets);

  // ---- Store Actions ----
  const setVoiceScreenFocused = useAppStore((s) => s.setVoiceScreenFocused);
  const pauseVoiceCapture = useAppStore((s) => s.pauseVoiceCapture);
  const resumeVoiceCapture = useAppStore((s) => s.resumeVoiceCapture);
  const continueInterruptedVoiceSession = useAppStore(
    (s) => s.continueInterruptedVoiceSession
  );
  const saveInterruptedVoiceSession = useAppStore(
    (s) => s.saveInterruptedVoiceSession
  );
  const dismissInterruptedVoiceSession = useAppStore(
    (s) => s.dismissInterruptedVoiceSession
  );
  const setVoiceMode = useAppStore((s) => s.setVoiceMode);
  const setVoiceBookScope = useAppStore((s) => s.setVoiceBookScope);
  const selectDialogueBookTarget = useAppStore(
    (s) => s.selectDialogueBookTarget
  );
  const clearActivePracticePassage = useAppStore(
    (s) => s.clearActivePracticePassage
  );
  const shuffleDialogueScenario = useAppStore((s) => s.shuffleDialogueScenario);
  const generateChapterScenarios = useAppStore(
    (s) => s.generateChapterScenarios
  );
  const generatingChapterScenarios = useAppStore(
    (s) => s.generatingChapterScenarios
  );
  const switchVoiceMode = useAppStore((s) => s.switchVoiceMode);
  const setVoiceTopicId = useAppStore((s) => s.setVoiceTopicId);
  const setVoiceLiveCoachingEnabled = useAppStore(
    (s) => s.setVoiceLiveCoachingEnabled
  );
  const startVoiceSession = useAppStore((s) => s.startVoiceSession);
  const startBookChapterVoicePractice = useAppStore(
    (s) => s.startBookChapterVoicePractice
  );
  const sendVoiceText = useAppStore((s) => s.sendVoiceText);
  const startHoldToSpeak = useAppStore((s) => s.startHoldToSpeak);
  const releaseHoldToSpeak = useAppStore((s) => s.releaseHoldToSpeak);
  const retryPendingVoiceClip = useAppStore((s) => s.retryPendingVoiceClip);
  const sendPendingClipAsText = useAppStore((s) => s.sendPendingClipAsText);
  const cancelHoldToSpeak = useAppStore((s) => s.cancelHoldToSpeak);
  const discardPendingVoiceClip = useAppStore((s) => s.discardPendingVoiceClip);
  const togglePlayVoiceClip = useAppStore((s) => s.togglePlayVoiceClip);
  const toggleSpeakCoachReply = useAppStore((s) => s.toggleSpeakCoachReply);
  const togglePlayFullSessionReplay = useAppStore(
    (s) => s.togglePlayFullSessionReplay
  );
  const pauseOrStopVoiceForViewSwitch = useAppStore(
    (s) => s.pauseOrStopVoiceForViewSwitch
  );
  const switchToQuietText = useAppStore((s) => s.switchToQuietText);
  const switchBackToVoiceFromQuietText = useAppStore(
    (s) => s.switchBackToVoiceFromQuietText
  );
  const switchVoiceDocument = useAppStore((s) => s.switchVoiceDocument);
  const stopVoiceCaptureOnLeave = useAppStore((s) => s.stopVoiceCaptureOnLeave);
  const getVoiceOnlineReviewPreview = useAppStore(
    (s) => s.getVoiceOnlineReviewPreview
  );
  const interruptVoice = useAppStore((s) => s.interruptVoice);
  const toggleVoiceMute = useAppStore((s) => s.toggleVoiceMute);
  const toggleVoiceAutoSpeak = useAppStore((s) => s.toggleVoiceAutoSpeak);
  const enableLiveMic = useAppStore((s) => s.enableLiveMic);
  const resetVoiceReviewState = useAppStore((s) => s.resetVoiceReviewState);
  const finishVoiceSession = useAppStore((s) => s.finishVoiceSession);
  const selectKnowledge = useAppStore((s) => s.selectKnowledge);
  const toggleFavoriteReply = useAppStore((s) => s.toggleFavoriteReply);

  const startRoleplay = useAppStore((s) => s.startRoleplay);
  const selectAdvisorProfile = useAppStore((s) => s.selectAdvisorProfile);
  const setAdvisorSelectedFields = useAppStore((s) => s.setAdvisorSelectedFields);
  const confirmAdvisorProfileSummary = useAppStore(
    (s) => s.confirmAdvisorProfileSummary
  );
  const clearAdvisorProfileSummary = useAppStore(
    (s) => s.clearAdvisorProfileSummary
  );
  const requestAdvisorReply = useAppStore((s) => s.requestAdvisorReply);
  const showToast = useAppStore((s) => s.showToast);

  // ---- Local UI State ----
  const [channel, setChannel] = useState<SpeakChannel>(
    channelParam === 'text' ? 'text' : 'voice'
  );
  const [quietTab, setQuietTab] = useState<QuietCoachTab>(
    modeParam === 'advisor' ? 'advisor' : 'roleplay'
  );
  const [voiceReviewed, setVoiceReviewed] = useState(false);
  const [reviewDetailExpanded, setReviewDetailExpanded] = useState(false);
  const [retryTargetSentence, setRetryTargetSentence] = useState<string | null>(
    null
  );
  // The store owns playback. Do not keep a second, stale copy of the audio in screen state.
  const [lastFinishedSession, setSummary] = useState<Pick<VoiceSession, 'id' | 'durationSec' | 'citedKnowledgeIds' | 'isDemo'> | null>(null);
  const setLastFinishedSession = useCallback((session: VoiceSession | null) => {
    setSummary(session ? { id: session.id, durationSec: session.durationSec,
      citedKnowledgeIds: session.citedKnowledgeIds, isDemo: session.isDemo } : null);
  }, []);
  const [lastFinishNotice, setLastFinishNotice] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [voiceSubmitting, setVoiceSubmitting] = useState(false);
  const preflight = useRef<AbortController | null>(null);
  const micPermissionDialog = useRef(false);
  const [customSpokenInput, setCustomSpokenInput] = useState('');
  const [showKeyboardInput, setShowKeyboardInput] = useState(false);
  const [askBookQuestionMode, setAskBookQuestionMode] = useState(false);
  const [pendingClipNoteInput, setPendingClipNoteInput] = useState('');
  const [isTapRecordingMode, setIsTapRecordingMode] = useState(false);
  const [liveAudioLevel, setLiveAudioLevel] = useState(0);
  const [hasQueuedAudio, setHasQueuedAudio] = useState(false);
  const [passageExpanded, setPassageExpanded] = useState(false);
  const [hasUnreadReply, setHasUnreadReply] = useState(false);
  const [activeTopExpanded, setActiveTopExpanded] = useState(false);
  const [expandedTurnGroundingKeys, setExpandedTurnGroundingKeys] = useState<
    Record<string, boolean>
  >({});

  // Sheets
  const [bookPickerOpen, setBookPickerOpen] = useState(false);
  const [bookPickerQuery, setBookPickerQuery] = useState('');
  const [bookPickerCategory, setBookPickerCategory] = useState('全部');
  const [bookPickerSelectedBookId, setBookPickerSelectedBookId] = useState<
    string | null
  >(null);
  const [setupChannel, setSetupChannel] = useState<SpeakChannel | null>(null);
  const homeVoice = useAppStore(
    s =>
      s.voicePreferences.geminiLiveVoiceId?.trim() ||
      s.voicePreferences.geminiVoiceName ||
      DEFAULT_FEATURED_LIVE_VOICE
  );
  const followRole = useAppStore(s => s.voicePreferences.autoMatchRoleVoice === true);
  const openAIHomeVoice = useAppStore(s =>
    s.voiceEndpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID &&
    (s.voicePreferences.channel === 'auto' || s.voicePreferences.channel === OPENAI_REALTIME_TRANSPORT)
      ? getOpenAIRealtimeVoiceLabel(s.voicePreferences.openAIRealtimeVoiceId)
      : null
  );
  const [tone, , tint, ink] = getVoicePaletteEntry(openAIHomeVoice ?? homeVoice);
  const toneLabel = openAIHomeVoice ?? (followRole ? '自动' : tone);
  const toneAccessibilityLabel = openAIHomeVoice ?? (followRole ? '跟随角色' : homeVoice + '，' + tone);
  const { fontScale } = useWindowDimensions();
  const showToneName = width >= 355 && (fontScale <= 1.2 || width >= 440);
  const [sectionConsent, setSectionConsent] = useState(false);
  const [grantingSection, setGrantingSection] = useState(false);
  const [groundingSheetOpen, setGroundingSheetOpen] = useState(false);
  const [channelInfoSheetOpen, setChannelInfoSheetOpen] = useState(false);
  const [moreSettingsSheetOpen, setMoreSettingsSheetOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const historyEpoch = useAppStore(s => s.datasetEpoch);
  const [sourceQuoteTarget, setSourceQuoteTarget] =
    useState<SourceQuoteTarget | null>(null);

  // Online review confirmation modal
  const [onlineReviewModalOpen, setOnlineReviewModalOpen] = useState(false);
  const [onlineReviewPreview, setOnlineReviewPreview] =
    useState<OnlineReviewPreviewData | null>(null);
  const [onlineReviewLoading, setOnlineReviewLoading] = useState(false);
  const [onlinePreviewExpanded, setOnlinePreviewExpanded] = useState(false);

  // Quiet Advisor local form & preview modal
  const [advisorQuestion, setAdvisorQuestion] = useState('');
  const [advisorIntent, setAdvisorIntent] = useState<string>(ADVISOR_INTENTS[0]);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [chatApproval, setChatApproval] = useState<{ preset: string; delivery: TextDelivery } | null>(null);
  const [advisorApproval, setAdvisorApproval] = useState<TextDelivery | null>(null);
  const [fieldEdits, setFieldEdits] = useState<
    Partial<Record<ProfileDraftField, string>>
  >({});
  const [copiedAdvisorTier, setCopiedAdvisorTier] =
    useState<AdvisorReplyTier | null>(null);
  const copiedTierTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Hold-to-speak & gesture safety refs
  const voiceInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(
    null
  );
  const useNativeMotionDriver = Platform.OS !== 'web';
  const scenarioFadeAnim = useRef(new Animated.Value(1)).current;
  const scenarioSlideAnim = useRef(new Animated.Value(0)).current;
  const scenarioScaleAnim = useRef(new Animated.Value(1)).current;
  const shuffleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const orbPressScale = useRef(new Animated.Value(1)).current;
  const bookLandScale = useRef(new Animated.Value(1)).current;
  const bookLandY = useRef(new Animated.Value(0)).current;
  const ledPulseAnim = useRef(new Animated.Value(1)).current;
  const pickerStepFade = useRef(new Animated.Value(1)).current;
  const pickerStepX = useRef(new Animated.Value(0)).current;
  const sheetDepthScale = useRef(new Animated.Value(1)).current;
  const sheetDepthY = useRef(new Animated.Value(0)).current;
  const viewEnterOpacity = useRef(new Animated.Value(1)).current;
  const viewEnterY = useRef(new Animated.Value(0)).current;
  const viewEnterScale = useRef(new Animated.Value(1)).current;
  const prevViewModeKeyRef = useRef<string | null>(null);
  const prevLandBookIdRef = useRef<string | null>(null);
  const chatScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(
    null
  );
  const isNearBottomRef = useRef(true);
  const previousChatHeight = useRef(0);
  const pinAfterKeyboard = useRef(false);
  useEffect(() => {
    if (!showKeyboardInput || Platform.OS === 'web') return;
    let afterResize: ReturnType<typeof setTimeout> | undefined;
    const show = Keyboard.addListener('keyboardDidShow', () => {
      if (afterResize) clearTimeout(afterResize);
      afterResize = setTimeout(() => {
        if (pinAfterKeyboard.current) {
          chatScrollRef.current?.scrollToEnd({ animated: false });
          isNearBottomRef.current = true;
        }
        pinAfterKeyboard.current = false;
      }, 100);
    });
    return () => {
      show.remove();
      if (afterResize) clearTimeout(afterResize);
      pinAfterKeyboard.current = false;
    };
  }, [showKeyboardInput]);
  const lastTranscriptSigRef = useRef('');
  const holdPressDownAtRef = useRef<number | null>(null);
  const holdStartResolvedRef = useRef(false);
  const holdStartPromiseRef = useRef<Promise<boolean> | null>(null);
  const holdGestureIdRef = useRef(0);
  const isStartingHoldRef = useRef(false);
  const isHoldPressedRef = useRef(false);
  const pendingReleaseOnStartRef = useRef(false);
  const webHoldReleaseCleanupRef = useRef<(() => void) | null>(null);
  const tapToggleActiveRef = useRef(false);
  const stoppingTapToggleRef = useRef(false);

  const detachWebHoldReleaseListeners = useCallback(() => {
    if (webHoldReleaseCleanupRef.current) {
      webHoldReleaseCleanupRef.current();
      webHoldReleaseCleanupRef.current = null;
    }
  }, []);

  // Ensure Web Songti serif font stack is injected once
  useEffect(() => {
    ensureWebDawnTypographyCss();
  }, []);

  // Ensure store bootstrap runs when `/` lands directly on SpeakScreen
  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  useEffect(() => {
    if (!isHoldRecording) {
      tapToggleActiveRef.current = false;
      stoppingTapToggleRef.current = false;
      setIsTapRecordingMode(false);
    }
  }, [isHoldRecording]);

  useEffect(() => {
    return () => {
      holdGestureIdRef.current += 1;
      detachWebHoldReleaseListeners();
      isHoldPressedRef.current = false;
      isStartingHoldRef.current = false;
      pendingReleaseOnStartRef.current = false;
      if (copiedTierTimerRef.current) {
        clearTimeout(copiedTierTimerRef.current);
      }
      if (shuffleTimerRef.current) {
        clearTimeout(shuffleTimerRef.current);
      }
    };
  }, [detachWebHoldReleaseListeners]);

  // 离页焦点守卫接线：进页调用 setVoiceScreenFocused(true)（不自动开麦），离页立刻停麦
  useFocusEffect(
    useCallback(() => {
      const focus = (foreground: boolean) => {
        if (!foreground && !micPermissionDialog.current) preflight.current?.abort();
        if (useAppStore.getState().voiceScreenFocused !== foreground) setVoiceScreenFocused(foreground);
      };
      const subscription = AppState.addEventListener('change', state => {
        if (state === 'background') focus(false);
        if (state === 'active') focus(true);
      });
      const visibility = () => focus(typeof document === 'undefined'
        ? AppState.currentState !== 'background' : !document.hidden);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', visibility);
      visibility();
      return () => {
        holdGestureIdRef.current += 1;
        detachWebHoldReleaseListeners();
        isHoldPressedRef.current = false;
        isStartingHoldRef.current = false;
        pendingReleaseOnStartRef.current = false;
        holdPressDownAtRef.current = null;
        preflight.current?.abort();
        subscription.remove();
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', visibility);
        focus(false);
      };
    }, [
      detachWebHoldReleaseListeners,
      setVoiceScreenFocused,
      stopVoiceCaptureOnLeave,
    ])
  );




  // ---- Books & Target Resolution ----
  const userBooks = useMemo(
    () =>
      bookShelf
        .filter((b) => b.source === 'user' && !isComicBook(b))
        .sort((a, b) => {
          const timeA =
            readingProgressByBook[a.id]?.updatedAt || a.lastUpdatedAt || '';
          const timeB =
            readingProgressByBook[b.id]?.updatedAt || b.lastUpdatedAt || '';
          if (timeA !== timeB) return timeB.localeCompare(timeA);
          return a.id.localeCompare(b.id);
        }),
    [bookShelf, readingProgressByBook]
  );

  const builtinBooksRanked = useMemo(() => {
    const builtins = bookShelf.filter((b) => b.source === 'builtin');
    return userInterests.length > 0
      ? rankBooksByInterests(builtins, userInterests)
      : builtins;
  }, [bookShelf, userInterests]);

  const bookPickerCategories = useMemo(() => {
    const cats = new Set<string>();
    for (const book of [...userBooks, ...builtinBooksRanked]) {
      const label = book.categoryLabel?.trim();
      if (label) cats.add(label);
    }
    return ['全部', ...Array.from(cats)];
  }, [userBooks, builtinBooksRanked]);

  const matchesBookPickerFilter = useCallback(
    (book: EnhancedBookShelfItem) => {
      if (
        bookPickerCategory !== '全部' &&
        book.categoryLabel !== bookPickerCategory
      ) {
        return false;
      }
      const q = bookPickerQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        book.title.toLowerCase().includes(q) ||
        (book.author ?? '').toLowerCase().includes(q) ||
        (book.categoryLabel ?? '').toLowerCase().includes(q)
      );
    },
    [bookPickerCategory, bookPickerQuery]
  );

  const filteredUserBooks = useMemo(
    () => userBooks.filter(matchesBookPickerFilter),
    [userBooks, matchesBookPickerFilter]
  );

  const filteredBuiltinBooks = useMemo(
    () => builtinBooksRanked.filter(matchesBookPickerFilter),
    [builtinBooksRanked, matchesBookPickerFilter]
  );

  const selectedPickerBook = useMemo(() => {
    if (!bookPickerSelectedBookId) return null;
    return (
      userBooks.find((b) => b.id === bookPickerSelectedBookId) ??
      builtinBooksRanked.find((b) => b.id === bookPickerSelectedBookId) ??
      null
    );
  }, [bookPickerSelectedBookId, userBooks, builtinBooksRanked]);

  const closeBookPicker = useCallback(() => {
    setBookPickerOpen(false);
    setBookPickerQuery('');
    setBookPickerCategory('全部');
    setBookPickerSelectedBookId(null);
  }, []);

  const defaultShelfBook = useMemo<EnhancedBookShelfItem | null>(() => {
    if (userBooks.length > 0) return userBooks[0] ?? null;
    if (builtinBooksRanked.length > 0) return builtinBooksRanked[0] ?? null;
    return bookShelf.find((b) => !isComicBook(b)) ?? null;
  }, [userBooks, builtinBooksRanked, bookShelf]);

  // 首次进入首页且尚无选中书籍时，自动原子锁定默认书（优先用户书架，否则内置示例书），绝不覆盖已有选择
  useEffect(() => {
    if (!initialized || autoInitializedTargetRef.current) return;
    if (lastScopedBookTarget || voiceBookId || activeVoiceSessionId) {
      autoInitializedTargetRef.current = true;
      return;
    }
    if (!defaultShelfBook) return;
    autoInitializedTargetRef.current = true;

    const saved = readingProgressByBook[defaultShelfBook.id];
    const targetCard =
      (saved?.cardId
        ? defaultShelfBook.chapters
            .flatMap((c) => c.cards)
            .find((k) => k.id === saved.cardId)
        : null) ??
      defaultShelfBook.readingContinueCard ??
      defaultShelfBook.continueCard ??
      defaultShelfBook.chapters[0]?.cards[0] ??
      null;
    const targetChapter =
      (targetCard?.chapterId
        ? defaultShelfBook.chapters.find(
            (ch) => ch.chapterId === targetCard.chapterId
          )
        : null) ??
      defaultShelfBook.readingContinueChapter ??
      defaultShelfBook.chapters[0] ??
      null;

    void selectDialogueBookTarget(
      {
        bookId: defaultShelfBook.id,
        bookTitle: defaultShelfBook.title,
        chapterId: targetChapter?.chapterId ?? null,
        chapterTitle: targetChapter?.chapterTitle ?? null,
        cardId: targetCard?.id ?? null,
      },
      'section_only'
    );
  }, [
    initialized,
    lastScopedBookTarget,
    voiceBookId,
    activeVoiceSessionId,
    defaultShelfBook,
    readingProgressByBook,
    selectDialogueBookTarget,
  ]);

  // 响应外部路由参数（兼容 /(tabs) 与旧链接 /(tabs)/speak?...，以及 ?openHistory=1 / ?fromPassage=1）
  useEffect(() => {
    const trimmedFresh = freshParam?.trim() ?? '';
    const isFreshEntry =
      trimmedFresh.length > 0 && trimmedFresh !== lastHandledFreshRef.current;
    if (isFreshEntry) {
      lastHandledFreshRef.current = trimmedFresh;
      setVoiceReviewed(false);
      setLastFinishedSession(null);
      setLastFinishNotice(null);
      setShowKeyboardInput(false);
      setAskBookQuestionMode(false);
      setPendingClipNoteInput('');
      if (!useAppStore.getState().activeVoiceSessionId) {
        resetVoiceReviewState();
      }
    }

    if (openHistoryParam === '1') {
      const openKey = `${trimmedFresh}|openHistory`;
      if (lastHandledOpenHistoryRef.current !== openKey) {
        lastHandledOpenHistoryRef.current = openKey;
        void (async () => {
          await pauseOrStopVoiceForViewSwitch('open_history');
          setHistoryDrawerOpen(true);
        })();
      }
    }

    if (channelParam === 'text') {
      void switchToQuietText('route_quiet_text');
      setChannel('text');
    } else if (channelParam === 'voice' || fromPassageParam === '1') {
      switchBackToVoiceFromQuietText();
      setChannel('voice');
      if (fromPassageParam === '1') {
        setVoiceReviewed(false);
        setLastFinishedSession(null);
        setLastFinishNotice(null);
      }
    }

    const trimmedKbId = cardIdParam?.trim() || kbIdParam?.trim() || '';
    const trimmedBookId = bookIdParam?.trim() ?? '';
    const trimmedBookTitle = bookTitleParam?.trim() ?? '';
    const trimmedChapterId = chapterIdParam?.trim() ?? '';
    const trimmedChapterTitle = chapterTitleParam?.trim() ?? '';
    const hasBookRouteParams = Boolean(
      trimmedBookId ||
        trimmedBookTitle ||
        trimmedChapterId ||
        trimmedChapterTitle
    );

    if (hasBookRouteParams) {
      const routeSig = `${trimmedFresh}|${trimmedBookId}|${trimmedBookTitle}|${trimmedChapterId}|${trimmedChapterTitle}|${trimmedKbId}`;
      if (routeSig !== lastHandledBookRouteRef.current) {
        const currentItems = useAppStore.getState().knowledgeItems;
        const currentShelf = useAppStore.getState().bookShelf;
        const matchedShelfBook =
          (trimmedBookId
            ? currentShelf.find((b) => b.id === trimmedBookId)
            : undefined) ??
          (trimmedBookTitle
            ? currentShelf.find((b) => b.title === trimmedBookTitle)
            : undefined) ??
          null;
        const matchedBuiltinBook =
          (trimmedBookId
            ? BUILTIN_BOOKS.find((b) => b.id === trimmedBookId)
            : undefined) ??
          (trimmedBookTitle
            ? BUILTIN_BOOKS.find((b) => b.title === trimmedBookTitle)
            : undefined) ??
          null;
        const matchedShelfChapter = matchedShelfBook
          ? (trimmedChapterId
              ? matchedShelfBook.chapters.find(
                  (c) => c.chapterId === trimmedChapterId
                )
              : undefined) ??
            (trimmedChapterTitle
              ? matchedShelfBook.chapters.find(
                  (c) => c.chapterTitle === trimmedChapterTitle
                )
              : undefined) ??
            null
          : null;
        const targetCard =
          (trimmedKbId
            ? currentItems.find((k) => k.id === trimmedKbId)
            : undefined) ??
          matchedShelfChapter?.cards[0] ??
          matchedShelfBook?.continueCard ??
          matchedShelfBook?.chapters[0]?.cards[0] ??
          (trimmedBookId
            ? currentItems.find((k) => k.bookId === trimmedBookId)
            : undefined) ??
          null;
        const resolvedBookId =
          trimmedBookId ||
          matchedShelfBook?.id ||
          matchedBuiltinBook?.id ||
          targetCard?.bookId ||
          null;
        const resolvedBookTitle =
          trimmedBookTitle ||
          matchedShelfBook?.title ||
          matchedBuiltinBook?.title ||
          targetCard?.bookTitle?.trim() ||
          '';
        const resolvedChapterId =
          trimmedChapterId ||
          matchedShelfChapter?.chapterId ||
          targetCard?.chapterId ||
          null;
        const resolvedChapterTitle =
          trimmedChapterTitle ||
          matchedShelfChapter?.chapterTitle ||
          targetCard?.chapterTitle?.trim() ||
          null;

        if (resolvedBookId) {
          void selectDialogueBookTarget(
            {
              bookId: resolvedBookId,
              bookTitle: resolvedBookTitle,
              chapterId: resolvedChapterId,
              chapterTitle: resolvedChapterTitle,
              cardId: targetCard?.id ?? (trimmedKbId || null),
            },
            targetCard?.id || trimmedKbId ? 'section_only' : 'book_only'
          );
          setVoiceMode('doc_quiz');
        }
        if (channelParam !== 'text') {
          setChannel('voice');
        }
        setVoiceReviewed(false);
        setLastFinishedSession(null);
        setLastFinishNotice(null);
        if (currentItems.length > 0 || currentShelf.length > 0) {
          lastHandledBookRouteRef.current = routeSig;
        }
      }
      return;
    }

    if (modeParam === 'advisor') {
      setQuietTab('advisor');
    } else if (modeParam === 'roleplay') {
      setQuietTab('roleplay');
    } else if (isVoiceModeParam(modeParam)) {
      if (useAppStore.getState().activeVoiceSessionId) {
        void switchVoiceMode(
          modeParam,
          trimmedKbId ? { loadedKnowledgeIds: [trimmedKbId] } : undefined
        ).catch(() => {
          // Toast 由 Store 提示
        });
      } else {
        setVoiceMode(modeParam);
      }
      if (channelParam !== 'text') {
        setChannel('voice');
      }
    }

    if (trimmedKbId) {
      const matchedKb = useAppStore
        .getState()
        .knowledgeItems.find((k) => k.id === trimmedKbId);
      if (matchedKb?.bookId) {
        void selectDialogueBookTarget(
          {
            bookId: matchedKb.bookId,
            bookTitle: matchedKb.bookTitle?.trim() || matchedKb.title,
            chapterId: matchedKb.chapterId ?? null,
            chapterTitle: matchedKb.chapterTitle?.trim() || null,
            cardId: matchedKb.id,
          },
          'section_only'
        );
      } else {
        selectKnowledge(trimmedKbId);
      }
      if (
        useAppStore.getState().activeVoiceSessionId &&
        !isVoiceModeParam(modeParam)
      ) {
        void switchVoiceDocument(trimmedKbId);
      }
    }
  }, [
    channelParam,
    modeParam,
    kbIdParam,
    cardIdParam,
    freshParam,
    bookIdParam,
    bookTitleParam,
    chapterIdParam,
    chapterTitleParam,
    fromPassageParam,
    openHistoryParam,
    knowledgeItems.length,
    bookShelf.length,
    pauseOrStopVoiceForViewSwitch,
    resetVoiceReviewState,
    selectDialogueBookTarget,
    selectKnowledge,
    setVoiceMode,
    switchBackToVoiceFromQuietText,
    switchToQuietText,
    switchVoiceDocument,
    switchVoiceMode,
  ]);

  // 同步 store quiet text 模式
  useEffect(() => {
    if (voiceQuietTextMode && channel !== 'text' && channelParam !== 'voice') {
      setChannel('text');
    }
  }, [voiceQuietTextMode, channel, channelParam]);

  // ---- Resolved Active Book / Chapter / Card / Scenario ----
  const activeBook = useMemo<EnhancedBookShelfItem | null>(() => {
    const candidateId =
      voiceBookId?.trim() || lastScopedBookTarget?.bookId?.trim() || null;
    if (candidateId) {
      const matched = bookShelf.find((b) => b.id === candidateId && !isComicBook(b));
      if (matched) return matched;
    }
    const candidateTitle =
      voiceBookTitle?.trim() || lastScopedBookTarget?.bookTitle?.trim() || null;
    if (candidateTitle) {
      const matched = bookShelf.find((b) => b.title === candidateTitle && !isComicBook(b));
      if (matched) return matched;
    }
    return defaultShelfBook;
  }, [
    voiceBookId,
    voiceBookTitle,
    lastScopedBookTarget,
    bookShelf,
    defaultShelfBook,
  ]);

  const currentDoc = useMemo<KnowledgeItem | null>(() => {
    const targetChapterId =
      voiceChapterId?.trim() || lastScopedBookTarget?.chapterId?.trim() || null;
    const prioritizedCardIds = [
      lastScopedBookTarget?.cardId?.trim() || null,
      selectedKnowledgeId?.trim() || null,
    ].filter((id): id is string => Boolean(id));

    for (const cardId of prioritizedCardIds) {
      const matched = knowledgeItems.find((k) => k.id === cardId);
      if (
        matched &&
        (!activeBook || !matched.bookId || matched.bookId === activeBook.id) &&
        (!targetChapterId ||
          !matched.chapterId ||
          matched.chapterId === targetChapterId)
      ) {
        return matched;
      }
    }

    if (activeBook && targetChapterId) {
      const matchedChapter = activeBook.chapters.find(
        (ch) => ch.chapterId === targetChapterId
      );
      if (matchedChapter?.cards[0]) {
        return matchedChapter.cards[0];
      }
    }

    if (activeBook) {
      const preferred =
        activeBook.readingContinueCard ??
        activeBook.continueCard ??
        activeBook.chapters[0]?.cards[0] ??
        null;
      if (preferred) return preferred;
    }
    return knowledgeItems[0] ?? null;
  }, [
    voiceChapterId,
    lastScopedBookTarget?.cardId,
    lastScopedBookTarget?.chapterId,
    selectedKnowledgeId,
    knowledgeItems,
    activeBook,
  ]);

  const matchedBoundPassage = useMemo(() => {
    if (!activePracticePassage) return null;
    const passageBookId = activePracticePassage.bookId?.trim() || null;
    const passageCardId = activePracticePassage.cardId?.trim() || null;
    const targetBookId =
      activeBook?.id?.trim() ||
      voiceBookId?.trim() ||
      lastScopedBookTarget?.bookId?.trim() ||
      null;
    const targetCardId =
      currentDoc?.id?.trim() ||
      lastScopedBookTarget?.cardId?.trim() ||
      selectedKnowledgeId?.trim() ||
      null;

    if (passageBookId && targetBookId && passageBookId !== targetBookId) {
      return null;
    }
    if (passageCardId && targetCardId && passageCardId !== targetCardId) {
      return null;
    }
    return activePracticePassage;
  }, [
    activePracticePassage,
    activeBook?.id,
    voiceBookId,
    lastScopedBookTarget?.bookId,
    lastScopedBookTarget?.cardId,
    currentDoc?.id,
    selectedKnowledgeId,
  ]);

  useEffect(() => {
    setPassageExpanded(false);
  }, [matchedBoundPassage?.passage, matchedBoundPassage?.cardId]);

  const activeChapterTitle = useMemo(() => {
    if (!activeBook && !currentDoc && !matchedBoundPassage) {
      return '';
    }
    return (
      voiceChapterTitle?.trim() ||
      lastScopedBookTarget?.chapterTitle?.trim() ||
      currentDoc?.chapterTitle?.trim() ||
      matchedBoundPassage?.chapterTitle?.trim() ||
      activeBook?.chapters[0]?.chapterTitle?.trim() ||
      currentDoc?.title?.trim() ||
      '第一章'
    );
  }, [
    voiceChapterTitle,
    lastScopedBookTarget?.chapterTitle,
    matchedBoundPassage?.chapterTitle,
    currentDoc,
    activeBook,
  ]);

  const activeChapterId = useMemo(() => {
    return (
      voiceChapterId?.trim() ||
      lastScopedBookTarget?.chapterId?.trim() ||
      currentDoc?.chapterId?.trim() ||
      matchedBoundPassage?.chapterId?.trim() ||
      activeBook?.chapters[0]?.chapterId ||
      null
    );
  }, [
    voiceChapterId,
    lastScopedBookTarget?.chapterId,
    matchedBoundPassage?.chapterId,
    currentDoc,
    activeBook,
  ]);

  const resolvedScenario = useMemo<DialogueScenarioTemplate>(() => {
    if (activeDialogueScenario) return activeDialogueScenario;
    const candidates = getScenariosForBook({
      source: activeBook?.source,
      title: activeBook?.title || '非暴力沟通',
      dimension: activeBook?.dimension ?? 'empathy',
      chapterTitle: activeChapterTitle,
      ...(activeBook?.categoryId ? { categoryId: activeBook.categoryId } : {}),
      userInterests,
    });
    return candidates[0]!;
  }, [activeDialogueScenario, activeBook, activeChapterTitle, userInterests]);

  const sourceExcerpt = useMemo(() => {
    if (!currentDoc) return '';
    return currentDoc.source === 'user' && currentDoc.rawSourceText?.trim()
      ? sectionExcerpt(currentDoc, 160)
      : (currentDoc.mantra?.trim() || currentDoc.summary?.trim() || '').slice(0, 120);
  }, [currentDoc]);

  const exercise = exerciseForRole(resolvedScenario.role);
  const script = useMemo(() => {
    if (exercise !== 'recite' || !currentDoc) return undefined;
    if (matchedBoundPassage) return matchedBoundPassage;
    const passage = (currentDoc.source === 'user' && currentDoc.rawSourceText?.trim()
      ? sectionExcerpt(currentDoc, 420)
      : currentDoc.exampleDialogue?.trim() || currentDoc.mantra?.trim() || currentDoc.summary?.trim() || currentDoc.coreMechanism?.trim()
    )?.slice(0, 420);
    if (!passage) return undefined;
    return {
      passage, cardId: currentDoc.id, bookId: activeBook?.id ?? null,
      bookTitle: activeBook?.title ?? null, chapterId: activeChapterId ?? null,
      chapterTitle: activeChapterTitle ?? null, localOnly: !!currentDoc.localOnly,
    };
  }, [exercise, currentDoc, matchedBoundPassage, activeBook, activeChapterId, activeChapterTitle]);

  const changeExercise = (next: SpokenExercise) => {
    if (isLiveSessionActive || isVoiceBusy || next === exercise) return;
    if (shuffleTimerRef.current) clearTimeout(shuffleTimerRef.current);
    scenarioFadeAnim.setValue(1);
    scenarioSlideAnim.setValue(0);
    scenarioScaleAnim.setValue(1);
    if (next === 'scene') {
      shuffleDialogueScenario();
    } else {
      const state = useAppStore.getState();
      state.selectDialogueScenario(pickReadingExercise(
        next, currentDoc?.dimension ?? activeBook?.dimension ?? 'expression', state.recentDialogueScenarioIds,
      ));
    }
    setRetryTargetSentence(null);
  };

  const currentVoicePreset = useMemo(() => {
    return (
      VOICE_COACH_PRESETS.find((p) => p.voiceMode === voiceMode) ??
      VOICE_COACH_PRESETS[0]
    );
  }, [voiceMode]);

  // ---- Honest Channel & Privacy Diagnostics ----
  const textDiag = channelDiagnostics?.text ?? null;
  const voiceDiag = channelDiagnostics?.voice ?? null;

  const isTextOnlineReady = Boolean(
    textDiag
      ? textDiag.ready
      : activeEndpoint &&
          (!activeEndpoint.requiresApiKey || activeEndpointHasApiKey)
  );
  const isRealtimeVoiceReady = Boolean(voiceDiag?.realtimeReady);
  const isLiveSessionActive = Boolean(activeVoiceSessionId);

  const activeVoiceTransport: VoiceTransport | null = isLiveSessionActive
    ? (voiceTransport ?? null)
    : null;
  const isActiveOnlineSession = Boolean(
    isLiveSessionActive &&
      (isRealtimeVoiceTransport(activeVoiceTransport) ||
        activeVoiceTransport === 'turn_audio')
  );
  const hasLocalOnlyTarget = Boolean(
    currentDoc?.localOnly === true ||
      matchedBoundPassage?.localOnly === true ||
      activeBook?.privacyScope === 'all_local'
  );
  const activeBookAllCards = useMemo(
    () => (activeBook ? activeBook.chapters.flatMap((ch) => ch.cards) : []),
    [activeBook]
  );
  const lockedBookCardCount = useMemo(
    () => activeBookAllCards.filter((card) => card.localOnly === true).length,
    [activeBookAllCards]
  );

  const effectiveVoiceChannel = useMemo(() => {
    const transport: VoiceTransport = isLiveSessionActive
      ? (activeVoiceTransport ?? 'device_speech')
      : hasLocalOnlyTarget
        ? 'device_speech'
        : voiceDiag?.routingDecision?.effectiveTransport ??
          voiceDiag?.effectiveTransport ??
          'device_speech';
    const isOnline = transport !== 'device_speech';
    const endpointName =
      voiceDiag?.routingDecision?.selectedEndpoint?.name ??
      voiceDiag?.endpointName ??
      voiceEndpoint?.name ??
      (transport === OPENAI_REALTIME_TRANSPORT ? 'OpenAI Realtime' : transport === 'gemini_live' ? 'Gemini Live' : '在线语音');
    const transportLabel =
      transport === OPENAI_REALTIME_TRANSPORT
        ? 'OpenAI Realtime 在线语音'
        : transport === 'gemini_live'
          ? 'Gemini Live 在线语音'
          : transport === 'turn_audio'
          ? '在线分段语音'
          : '本机离线模式 · 零外发';
    return {
      transport,
      isOnline,
      endpointName,
      transportLabel,
    };
  }, [
    isLiveSessionActive,
    activeVoiceTransport,
    hasLocalOnlyTarget,
    voiceDiag,
    voiceEndpoint,
  ]);

  const isRealtimeVoiceMode = isRealtimeVoiceTransport(effectiveVoiceChannel.transport);
  const hasVoiceError =
    voiceStatus === 'error' || Boolean(voiceErrorMessage?.trim());

  // 严禁在活跃在线会话中伪报「仅本机离线保护」
  const showLocalOnlyVoiceNotice = Boolean(
    !isActiveOnlineSession &&
      ((voiceForcedOfflineForLocalOnly &&
        (!isLiveSessionActive || activeVoiceTransport === 'device_speech')) ||
        (activeVoiceTransport === 'device_speech' &&
          (hasLocalOnlyTarget || Boolean(voiceLocalOnlyNotice?.trim()))) ||
        (!isLiveSessionActive && hasLocalOnlyTarget))
  );
  const showActiveOnlineChannelTag = Boolean(
    isActiveOnlineSession &&
      (hasLocalOnlyTarget || Boolean(voiceLocalOnlyNotice?.trim()))
  );

  // 唯一真实传输通道判定：严格区分在线 turn_audio 与本机离线 device_speech
  const resolvedVoiceTransport: VoiceTransport =
    voiceTransport ?? effectiveVoiceChannel.transport;
  const isTurnAudioMode = resolvedVoiceTransport === 'turn_audio';
  const isEffectiveOfflineChannel = Boolean(
    resolvedVoiceTransport === 'device_speech' || showLocalOnlyVoiceNotice
  );

  const headerError = channel === 'voice' && hasVoiceError;
  const headerOffline = channel === 'text' ? !isTextOnlineReady : isEffectiveOfflineChannel;
  const topModeStatusText = channel === 'text' ? (isTextOnlineReady ? '文字就绪' : '待连接')
    : interruptedVoiceSession ? '已中断' : hasVoiceError ? '未接通'
    : voiceStatus === 'connecting' ? '连接中'
    : isActiveOnlineSession ? '通话中'
    : hasLocalOnlyTarget ? '仅本机'
    : isRealtimeVoiceReady ? '语音就绪'
    : isTurnAudioMode ? '分段语音' : '待连接';

  const topChannelDetailInfo = useMemo(() => {
    const timerSuffix = isLiveSessionActive
      ? `（已进行 ${formatTimer(voiceDurationSec)}）`
      : '';
    if (hasVoiceError) {
      return {
        headline: '语音通道连接异常',
        subtitle: getCompactVoiceErrorBody(
          voiceErrorMessage ?? '请检查麦克风权限、网络和语音服务。'
        ),
        badge: '连接异常',
      };
    }
    if (hasLocalOnlyTarget) {
      return {
        headline: '本节仅在本机使用',
        subtitle: '可离线朗读和录音跟读。在线通话需要你先允许使用本节。',
        badge: '仅本机',
      };
    }
    if (isActiveOnlineSession || isRealtimeVoiceReady) {
      return {
        headline: `${effectiveVoiceChannel.endpointName}${timerSuffix}`,
        subtitle: '实时通话会把麦克风声音和你选中的书摘发给语音服务。挂断或离开通话页时关闭麦克风。',
        badge: isActiveOnlineSession ? '通话中' : '已配置',
      };
    }
    return {
      headline: '连接实时语音',
      subtitle: '在语音设置选择 Gemini Live 或 OpenAI Realtime。也可以直接阅读、离线朗读和录音跟读。',
      badge: '待连接',
    };
  }, [hasVoiceError, voiceErrorMessage, isLiveSessionActive, voiceDurationSec,
    isActiveOnlineSession, isRealtimeVoiceReady, effectiveVoiceChannel, hasLocalOnlyTarget]);

  const realUtterances = useMemo(
    () => voiceTranscript.filter(isRealUserUtterance),
    [voiceTranscript]
  );

  const recordedUserTurnCount = useMemo(
    () =>
      voiceTranscript.filter(
        (entry) =>
          entry.role === 'user' &&
          entry.text.trim().length > 0 &&
          Boolean(entry.audioUri?.trim()) &&
          typeof entry.audioDurationSec === 'number' &&
          entry.audioDurationSec > 0
      ).length,
    [voiceTranscript]
  );

  const hasMeasuredProsody = Boolean(
    voiceProsody &&
      !voiceIsDemo &&
      recordedUserTurnCount > 0 &&
      voiceProsody.wordsPerMin > 0
  );

  const isVoiceThinking = Boolean(
    !isHoldRecording &&
      (voiceSubmitting || storeVoiceSubmitting) &&
      voiceStatus !== 'connecting'
  );
  const isReviewedState = voiceReviewed && !isLiveSessionActive;
  const isActiveDialogueView = Boolean(
    isLiveSessionActive || interruptedVoiceSession || isHoldRecording || (!isReviewedState && voiceTranscript.length > 0) || pendingVoiceClip
  );

  useEffect(() => {
    if (!isActiveDialogueView) {
      setActiveTopExpanded(false);
    }
  }, [isActiveDialogueView]);

  const canUpgradeToOnlineReview = Boolean(
    voiceReviewed &&
      lastFinishedSession &&
      !lastFinishedSession.isDemo &&
      realUtterances.length > 0 &&
      lastVoiceReview?.source !== 'ai' &&
      isTextOnlineReady
  );

  // ---- Audio Level Animation & VoiceOrb 4-State Motion Wiring ----
  const isGeminiLiveSession = Boolean(
    isLiveSessionActive && isRealtimeVoiceTransport(voiceTransport)
  );
  const isPlayingCoachReplyAudio = Boolean(
    (playingAudioKey &&
      (playingAudioKey.startsWith('coach-clip-') ||
        playingAudioKey.startsWith('coach-tts-'))) ||
      (isPlayingFullSession &&
        fullSessionPlayingIndex !== null &&
        voiceTranscript[fullSessionPlayingIndex]?.role === 'assistant')
  );
  const isVoiceSpeaking = Boolean(
    voiceStatus === 'speaking' || isPlayingCoachReplyAudio || (isGeminiLiveSession && hasQueuedAudio)
  );

  useEffect(() => {
    if (!isGeminiLiveSession || hasVoiceError || isReviewedState) {
      setLiveAudioLevel(0);
      setHasQueuedAudio(false);
      return;
    }
    const tick = () => {
      const level = liveMeter.read();
      setHasQueuedAudio(level.playing);
      setLiveAudioLevel(reduceMotion ? 0 : Math.round(
        (level.playing ? level.speaker : voiceMuted || voiceCapturePaused ? 0 : level.mic) * 20
      ) / 20);
    };
    tick();
    const timer = setInterval(tick, reduceMotion ? 300 : 90);
    return () => clearInterval(timer);
  }, [isGeminiLiveSession, hasVoiceError, isReviewedState, voiceMuted, voiceCapturePaused, reduceMotion]);

  const orbState: VoiceOrbState = voiceCapturePaused
    ? 'paused'
    : hasVoiceError
      ? 'muted'
      : isReviewedState
        ? 'reviewed'
        : isHoldRecording
          ? 'listening'
          : voiceStatus === 'connecting'
            ? 'connecting'
            : isVoiceThinking
              ? 'thinking'
              : isVoiceSpeaking
                ? 'speaking'
                : !isLiveSessionActive
                  ? 'idle'
                  : voiceMuted || (isGeminiLiveSession && !voiceMicActive)
                    ? 'muted'
                    : isGeminiLiveSession
                      ? 'listening'
                      : 'idle';

  const orbLevel = voiceCapturePaused || hasVoiceError ? 0 : liveAudioLevel;

  // ---- Start Context Helpers ----
  const getLoadedKnowledgeIdsForStart = (): string[] => {
    if (currentDoc) return [currentDoc.id];
    return [...currentVoicePreset.defaultKnowledgeIds];
  };

  const getScenarioStartPayload = () => ({
    scenarioRole: resolvedScenario.role,
    scenarioPrompt: exercise !== 'scene' ? resolvedScenario.practiceGoal : [
      resolvedScenario.promptLine1, resolvedScenario.promptLine2,
      resolvedScenario.openingLine?.trim() ? '开场台词「' + resolvedScenario.openingLine.trim() + '」' : '',
    ].filter(Boolean).join(' '),
    boundPassage: script ?? matchedBoundPassage ?? undefined,
  });

  const getBookTargetStartOptions = () => ({
    ...(activeBook?.id ? { bookId: activeBook.id } : {}),
    ...(activeBook?.title ? { bookTitle: activeBook.title } : {}),
    ...(activeChapterId ? { chapterId: activeChapterId } : {}),
    ...(activeChapterTitle ? { chapterTitle: activeChapterTitle } : {}),
    ...(currentDoc?.id
      ? { cardId: currentDoc.id, focusKnowledgeId: currentDoc.id }
      : {}),
  });

  // ---- Handlers ----
  const handleToggleChannel = () => {
    if (channel === 'voice') {
      holdGestureIdRef.current += 1;
      detachWebHoldReleaseListeners();
      isHoldPressedRef.current = false;
      isStartingHoldRef.current = false;
      pendingReleaseOnStartRef.current = false;
      tapToggleActiveRef.current = false;
      stoppingTapToggleRef.current = false;
      setIsTapRecordingMode(false);
      void switchToQuietText('switch_quiet_text');
      setChannel('text');
    } else {
      switchBackToVoiceFromQuietText();
      setChannel('voice');
    }
  };

  const handleOpenHistoryDrawer = async () => {
    await pauseOrStopVoiceForViewSwitch('open_history');
    setHistoryDrawerOpen(true);
  };

  const handleOpenBookPage = (bookId: string, cardId?: string | null) => {
    const cleanBookId = bookId.trim();
    if (!cleanBookId) return;
    const query = cardId?.trim()
      ? `?cardId=${encodeURIComponent(cardId.trim())}`
      : '';
    router.push(`/book/${encodeURIComponent(cleanBookId)}${query}` as Href);
  };

  const handleAdjustLocalOnlyPermission = () => {
    if (activeBook?.id) {
      handleOpenBookPage(activeBook.id, currentDoc?.id ?? null);
      return;
    }
    if (currentDoc?.id) {
      router.push(`/knowledge/${encodeURIComponent(currentDoc.id)}` as Href);
      return;
    }
    router.push('/settings' as Href);
  };

  const toggleTurnGroundingExpanded = useCallback((turnKey: string) => {
    setExpandedTurnGroundingKeys((prev) => ({
      ...prev,
      [turnKey]: !prev[turnKey],
    }));
  }, []);

  const handleShuffleScenario = () => {
    const advance = () => {
      if (exercise === 'scene') {
        shuffleDialogueScenario(payload);
      } else {
        const state = useAppStore.getState();
        state.selectDialogueScenario(pickReadingExercise(
          exercise, currentDoc?.dimension ?? 'expression', state.recentDialogueScenarioIds,
        ));
      }
    };
    const payload = activeBook
      ? {
          id: activeBook.id,
          title: activeBook.title,
          dimension: activeBook.dimension,
          chapterTitle: activeChapterTitle,
        }
      : undefined;

    if (reduceMotion) {
      advance();
      return;
    }

    if (shuffleTimerRef.current) {
      clearTimeout(shuffleTimerRef.current);
      shuffleTimerRef.current = null;
    }
    scenarioFadeAnim.stopAnimation();
    scenarioSlideAnim.stopAnimation();
    scenarioScaleAnim.stopAnimation();

    // 1A 两段式退场 → 换台词 → 弹簧升入
    Animated.parallel([
      Animated.timing(scenarioFadeAnim, {
        toValue: 0,
        duration: 135,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNativeMotionDriver,
      }),
      Animated.timing(scenarioSlideAnim, {
        toValue: -8,
        duration: 135,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNativeMotionDriver,
      }),
      Animated.timing(scenarioScaleAnim, {
        toValue: 0.985,
        duration: 135,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNativeMotionDriver,
      }),
    ]).start();

    shuffleTimerRef.current = setTimeout(() => {
      shuffleTimerRef.current = null;
      advance();
      scenarioFadeAnim.setValue(0);
      scenarioSlideAnim.setValue(10);
      scenarioScaleAnim.setValue(0.985);
      Animated.parallel([
        Animated.timing(scenarioFadeAnim, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNativeMotionDriver,
        }),
        Animated.spring(scenarioSlideAnim, {
          toValue: 0,
          damping: 19,
          stiffness: 230,
          mass: 0.72,
          useNativeDriver: useNativeMotionDriver,
        }),
        Animated.spring(scenarioScaleAnim, {
          toValue: 1,
          damping: 19,
          stiffness: 230,
          mass: 0.72,
          useNativeDriver: useNativeMotionDriver,
        }),
      ]).start();
    }, 140);
  };

  const anySheetOpen =
    setupChannel !== null || sectionConsent ||
    bookPickerOpen ||
    groundingSheetOpen ||
    channelInfoSheetOpen ||
    moreSettingsSheetOpen ||
    historyDrawerOpen ||
    Boolean(sourceQuoteTarget) ||
    onlineReviewModalOpen ||
    previewModalOpen || Boolean(chatApproval);
  // Tabs remain mounted while reading. Stop the orb and LED when obscured.
  const voiceVisible = useAppStore((s) => s.voiceScreenFocused);
  const restMotion = reduceMotion || !voiceVisible || anySheetOpen;

  useEffect(() => {
    sheetDepthScale.stopAnimation();
    sheetDepthY.stopAnimation();
    if (reduceMotion) {
      sheetDepthScale.setValue(anySheetOpen ? 0.97 : 1);
      sheetDepthY.setValue(anySheetOpen ? 4 : 0);
      return;
    }
    Animated.parallel([
      Animated.spring(sheetDepthScale, {
        toValue: anySheetOpen ? 0.955 : 1,
        damping: 22,
        stiffness: 260,
        mass: 0.78,
        useNativeDriver: useNativeMotionDriver,
      }),
      Animated.spring(sheetDepthY, {
        toValue: anySheetOpen ? 8 : 0,
        damping: 22,
        stiffness: 260,
        mass: 0.78,
        useNativeDriver: useNativeMotionDriver,
      }),
    ]).start();
  }, [
    anySheetOpen,
    reduceMotion,
    sheetDepthScale,
    sheetDepthY,
    useNativeMotionDriver,
  ]);

  const activeViewModeKey = `${channel}:${
    isReviewedState ? 'review' : isActiveDialogueView ? 'active' : 'idle'
  }`;

  useEffect(() => {
    if (prevViewModeKeyRef.current === null) {
      prevViewModeKeyRef.current = activeViewModeKey;
      return;
    }
    if (prevViewModeKeyRef.current === activeViewModeKey) return;
    prevViewModeKeyRef.current = activeViewModeKey;
    if (reduceMotion) {
      viewEnterOpacity.setValue(1);
      viewEnterY.setValue(0);
      viewEnterScale.setValue(1);
      return;
    }
    viewEnterOpacity.stopAnimation();
    viewEnterY.stopAnimation();
    viewEnterScale.stopAnimation();
    viewEnterOpacity.setValue(0);
    viewEnterY.setValue(20);
    viewEnterScale.setValue(0.975);
    Animated.parallel([
      Animated.timing(viewEnterOpacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNativeMotionDriver,
      }),
      Animated.spring(viewEnterY, {
        toValue: 0,
        damping: 22,
        stiffness: 230,
        mass: 0.78,
        useNativeDriver: useNativeMotionDriver,
      }),
      Animated.spring(viewEnterScale, {
        toValue: 1,
        damping: 22,
        stiffness: 230,
        mass: 0.78,
        useNativeDriver: useNativeMotionDriver,
      }),
    ]).start();
  }, [
    activeViewModeKey,
    reduceMotion,
    useNativeMotionDriver,
    viewEnterOpacity,
    viewEnterScale,
    viewEnterY,
  ]);

  // 1A 朝霞书语 · 顶部 LED 呼吸脉冲 + 换书封面弹簧落位 + 书单/章节平滑切页
  useEffect(() => {
    ledPulseAnim.stopAnimation();
    if (restMotion) {
      ledPulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(ledPulseAnim, {
          toValue: 0.38,
          duration: 1000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNativeMotionDriver,
        }),
        Animated.timing(ledPulseAnim, {
          toValue: 1,
          duration: 1000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNativeMotionDriver,
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [ledPulseAnim, restMotion, useNativeMotionDriver]);

  const activeBookIdForMotion = activeBook?.id ?? null;
  useEffect(() => {
    if (!activeBookIdForMotion) return;
    if (prevLandBookIdRef.current === null) {
      prevLandBookIdRef.current = activeBookIdForMotion;
      return;
    }
    if (prevLandBookIdRef.current === activeBookIdForMotion) return;
    prevLandBookIdRef.current = activeBookIdForMotion;
    if (reduceMotion) return;
    bookLandScale.stopAnimation();
    bookLandY.stopAnimation();
    bookLandScale.setValue(0.86);
    bookLandY.setValue(-5);
    Animated.parallel([
      Animated.spring(bookLandScale, {
        toValue: 1,
        damping: 14,
        stiffness: 220,
        mass: 0.7,
        useNativeDriver: useNativeMotionDriver,
      }),
      Animated.spring(bookLandY, {
        toValue: 0,
        damping: 16,
        stiffness: 210,
        mass: 0.7,
        useNativeDriver: useNativeMotionDriver,
      }),
    ]).start();
  }, [
    activeBookIdForMotion,
    bookLandScale,
    bookLandY,
    reduceMotion,
    useNativeMotionDriver,
  ]);

  useEffect(() => {
    if (!bookPickerOpen) return;
    if (reduceMotion) {
      pickerStepFade.setValue(1);
      pickerStepX.setValue(0);
      return;
    }
    pickerStepFade.stopAnimation();
    pickerStepX.stopAnimation();
    pickerStepFade.setValue(0.2);
    pickerStepX.setValue(bookPickerSelectedBookId ? 18 : -18);
    Animated.parallel([
      Animated.timing(pickerStepFade, {
        toValue: 1,
        duration: 210,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNativeMotionDriver,
      }),
      Animated.spring(pickerStepX, {
        toValue: 0,
        damping: 20,
        stiffness: 250,
        mass: 0.72,
        useNativeDriver: useNativeMotionDriver,
      }),
    ]).start();
  }, [
    bookPickerOpen,
    bookPickerSelectedBookId,
    pickerStepFade,
    pickerStepX,
    reduceMotion,
    useNativeMotionDriver,
  ]);

  const handleOrbPressIn = useCallback(() => {
    if (reduceMotion) return;
    orbPressScale.stopAnimation();
    Animated.spring(orbPressScale, {
      toValue: 0.94,
      damping: 16,
      stiffness: 320,
      mass: 0.65,
      useNativeDriver: useNativeMotionDriver,
    }).start();
  }, [orbPressScale, reduceMotion, useNativeMotionDriver]);

  const handleOrbPressOut = useCallback(() => {
    if (reduceMotion) {
      orbPressScale.setValue(1);
      return;
    }
    orbPressScale.stopAnimation();
    Animated.spring(orbPressScale, {
      toValue: 1,
      damping: 14,
      stiffness: 240,
      mass: 0.68,
      useNativeDriver: useNativeMotionDriver,
    }).start();
  }, [orbPressScale, reduceMotion, useNativeMotionDriver]);

  const scrollToChatBottom = useCallback(() => {
    chatScrollRef.current?.scrollToEnd({ animated: !reduceMotion });
    isNearBottomRef.current = true;
    setHasUnreadReply(false);
  }, [reduceMotion]);

  const handleChatScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { layoutMeasurement, contentOffset, contentSize } = event.nativeEvent;
      // 软键盘挤压视口时，旧偏移量仍对应最底部。不能因此误以为用户向上翻了历史。
      const previousHeight = previousChatHeight.current;
      previousChatHeight.current = layoutMeasurement.height;
      if (isNearBottomRef.current && previousHeight > layoutMeasurement.height) {
        chatScrollRef.current?.scrollToEnd({ animated: false });
        return;
      }
      const nearBottom =
        layoutMeasurement.height + contentOffset.y >= contentSize.height - 96;
      isNearBottomRef.current = nearBottom;
      if (nearBottom) {
        setHasUnreadReply(false);
      }
    },
    []
  );

  // Incremental captions can resize several times inside a frame. Never animate each
  // fragment or the intermediate scroll position looks like a manual scroll back.
  const handleChatContentSizeChange = useCallback(() => {
    if (isNearBottomRef.current) chatScrollRef.current?.scrollToEnd({ animated: false });
  }, []);
  useEffect(() => {
    if (!isNearBottomRef.current || !isActiveDialogueView) return;
    const frame = requestAnimationFrame(handleChatContentSizeChange);
    return () => cancelAnimationFrame(frame);
  }, [width, isActiveDialogueView, handleChatContentSizeChange]);

  const lastTranscriptMessageText =
    voiceTranscript[voiceTranscript.length - 1]?.text ?? '';

  useEffect(() => {
    if (voiceTranscript.length === 0) {
      lastTranscriptSigRef.current = '';
      isNearBottomRef.current = true;
      setHasUnreadReply(false);
      setExpandedTurnGroundingKeys({});
      return;
    }
    const nextSig = `${voiceTranscript.length}:${lastTranscriptMessageText}`;
    if (nextSig === lastTranscriptSigRef.current) return;
    lastTranscriptSigRef.current = nextSig;

    if (isNearBottomRef.current) {
      const rafId = requestAnimationFrame(() => {
        chatScrollRef.current?.scrollToEnd({ animated: !reduceMotion });
      });
      setHasUnreadReply(false);
      return () => cancelAnimationFrame(rafId);
    }
    setHasUnreadReply(true);
    return undefined;
  }, [voiceTranscript.length, lastTranscriptMessageText, reduceMotion]);

  const handleSelectBookAndChapter = async (
    book: EnhancedBookShelfItem,
    chapter: BookChapterSummary | null
  ) => {
    const targetChapter =
      chapter ?? book.readingContinueChapter ?? book.chapters[0] ?? null;
    const targetCard =
      (chapter
        ? chapter.cards[0]
        : (book.readingContinueCard ??
          book.continueCard ??
          targetChapter?.cards[0])) ?? null;

    closeBookPicker();
    setVoiceReviewed(false);
    setLastFinishedSession(null);
    setLastFinishNotice(null);

    const keepBookScope =
      Boolean(chapter) &&
      activeBook?.id === book.id &&
      voiceBookScope === 'book_only';
    await selectDialogueBookTarget(
      {
        bookId: book.id,
        bookTitle: book.title,
        chapterId: targetChapter?.chapterId ?? null,
        chapterTitle: targetChapter?.chapterTitle ?? null,
        cardId: targetCard?.id ?? null,
      },
      chapter ? (keepBookScope ? 'book_only' : 'section_only') : 'book_only'
    );
    setVoiceMode('doc_quiz');
    showToast(
      chapter
        ? `已切换到《${book.title}》· ${chapter.chapterTitle}`
        : `已切换到《${book.title}》`,
      'info'
    );
  };

  const handleSelectScope = (scope: VoiceBookScope) => {
    if (scope === voiceBookScope) return;
    setVoiceBookScope(scope);
    showToast(
      scope === 'section_only'
        ? '已切为「仅用本节」：只依据当前节与选段'
        : scope === 'book_only'
          ? '已切为「仅用本书」：可关联本书其他章节'
          : '已切为「允许跨书」：可关联全部公开内容',
      'info'
    );
  };

  const openVoiceSetup = () => router.push({ pathname: '/settings', params: { section: 'voice' } });

  const openSetupFor = (channel: SpeakChannel) => {
    if (channel === 'voice') openVoiceSetup();
    else setSetupChannel('text');
  };

  const checkCallReady = () => {
    if (hasLocalOnlyTarget) {
      setSectionConsent(true);
      return false;
    }
    if (!isRealtimeVoiceMode || !isRealtimeVoiceReady) {
      openVoiceSetup();
      return false;
    }
    return true;
  };

  const grantCurrentSection = async () => {
    const targetId = matchedBoundPassage?.cardId ?? currentDoc?.id;
    if (grantingSection) return;
    if (!targetId) {
      setSectionConsent(false);
      handleAdjustLocalOnlyPermission();
      return;
    }
    setGrantingSection(true);
    try {
      const state = useAppStore.getState();
      await state.setKnowledgeLocalOnly(targetId, false);
      const passage = useAppStore.getState().activePracticePassage;
      if (passage?.cardId === targetId) {
        state.setActivePracticePassage({ ...passage, localOnly: false });
      }
      setVoiceBookScope('section_only');
      setSectionConsent(false);
      if (channel === 'voice' ? !isRealtimeVoiceReady : !isTextOnlineReady) openSetupFor(channel);
    } catch {
      showToast('权限更新失败，本次没有发起通话。', 'error');
    } finally {
      setGrantingSection(false);
    }
  };

  const grantWholeBook = async () => {
    const bookId = activeBook?.id;
    if (grantingSection || !bookId) return;
    setGrantingSection(true);
    try {
      const state = useAppStore.getState();
      await state.setBookLocalOnly(bookId, false);
      const passage = useAppStore.getState().activePracticePassage;
      if (passage?.bookId === bookId) {
        state.setActivePracticePassage({ ...passage, localOnly: false });
      }
      setVoiceBookScope('book_only');
      setSectionConsent(false);
      if (channel === 'voice' ? !isRealtimeVoiceReady : !isTextOnlineReady) {
        openSetupFor(channel);
      }
    } catch {
      showToast('整书权限更新失败，请稍后重试。', 'error');
    } finally {
      setGrantingSection(false);
    }
  };

  const isCustomChapterScenario = Boolean(
    resolvedScenario.id.startsWith('sc-ai-')
  );

  const handleGenerateChapterScenarios = async () => {
    if (generatingChapterScenarios) return;
    if (!activeBook || !currentDoc) {
      showToast('请先选择一本书和章节，再按本章生成场景。', 'warning');
      return;
    }
    if (hasLocalOnlyTarget) {
      setSectionConsent(true);
      return;
    }
    if (!isTextOnlineReady) {
      showToast('请先连接文字 AI，即可按当前章节正文现编场景。', 'info');
      setSetupChannel('text');
      return;
    }
    const res = await generateChapterScenarios({
      bookId: activeBook.id,
      chapterId: activeChapterId,
      cardId: currentDoc.id,
      bookTitle: activeBook.title,
      chapterTitle: activeChapterTitle,
      force: isCustomChapterScenario,
    });
    if (res.blockedByLocalOnly) {
      setSectionConsent(true);
      return;
    }
    if (res.needsTextSetup) {
      setSetupChannel('text');
      return;
    }
    if (res.ok && !reduceMotion) {
      scenarioFadeAnim.setValue(0.35);
      scenarioSlideAnim.setValue(8);
      Animated.parallel([
        Animated.timing(scenarioFadeAnim, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNativeMotionDriver,
        }),
        Animated.timing(scenarioSlideAnim, {
          toValue: 0,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: useNativeMotionDriver,
        }),
      ]).start();
    }
  };

  const allowCallMicrophone = async () => {
    if (preflight.current || !useAppStore.getState().voiceScreenFocused) return false;
    // Resolve system permission before creating a session or sending any book context.
    if (Platform.OS !== 'web') {
      const controller = new AbortController();
      preflight.current = controller;
      try {
        await requestForegroundMicrophone(controller.signal, open => { micPermissionDialog.current = open; });
        if (controller.signal.aborted || !useAppStore.getState().voiceScreenFocused) return false;
      } catch (err) {
        if (controller.signal.aborted) return false;
        if (err instanceof Error && err.message === MIC_ACCESS_DENIED) {
          Alert.alert('需要麦克风权限', '本次没有拨出。允许晴语访问麦克风后，就能用语音对话。', [
            {text: '稍后再说', style: 'cancel'},
            {text: '打开设置', onPress: () => { void Linking.openSettings().catch(() => showToast(MIC_ACCESS_DENIED, 'warning')); }},
          ]);
        } else {
          showToast('未能打开麦克风，请回到晴语后再试。', 'warning');
        }
        return false;
      } finally {
        if (preflight.current === controller) preflight.current = null;
      }
    }
    return true;
  };

  const handleStartSession = async () => {
    if (exercise === 'recite' && !script?.passage.trim()) {
      showToast('请先选择有正文的章节，再练朗读。', 'warning');
      return;
    }
    if (voiceSubmitting || storeVoiceSubmitting || preflight.current || !checkCallReady()) return;
    if (!(await allowCallMicrophone())) return;
    if (useAppStore.getState().voiceQuietTextMode) {
      switchBackToVoiceFromQuietText();
    }
    const targetTransport = effectiveVoiceChannel.transport;
    const shouldEnableLiveMic = true;
    const isDemo = false;

    setVoiceReviewed(false);
    setLastFinishedSession(null);
    setLastFinishNotice(null);
    setVoiceSubmitting(true);
    try {
      const scenarioPayload = getScenarioStartPayload();
      if (activeBook?.id) {
        await startBookChapterVoicePractice({
          bookId: activeBook.id,
          bookTitle: activeBook.title,
          chapterId: activeChapterId,
          chapterTitle: activeChapterTitle,
          cardId: currentDoc?.id ?? null,
          focusKnowledgeId: currentDoc?.id ?? null,
          loadedKnowledgeIds: getLoadedKnowledgeIdsForStart(),
          bookScope: voiceBookScope,
          voiceMode: 'doc_quiz',
          transport: targetTransport,
          topicId: voiceTopicId,
          enableLiveCoachingTips: voiceLiveCoachingEnabled,
          enableMicrophone: shouldEnableLiveMic,
          isDemo,
          ...scenarioPayload,
        });
      } else {
        await startVoiceSession({
          voiceMode,
          loadedKnowledgeIds: getLoadedKnowledgeIdsForStart(),
          ...getBookTargetStartOptions(),
          bookScope: voiceBookScope,
          transport: targetTransport,
          topicId: voiceTopicId,
          enableLiveCoachingTips: voiceLiveCoachingEnabled,
          enableMicrophone: shouldEnableLiveMic,
          isDemo,
          ...scenarioPayload,
        });
      }
    } finally {
      setVoiceSubmitting(false);
    }
  };

  const handleSendVoiceText = async (
    overrideText?: string,
    clearTarget: 'keyboard' | 'pending' | 'none' = 'keyboard'
  ) => {
    if (voiceSubmitting) return;
    const rawTextToSend = (overrideText ?? customSpokenInput).trim();
    if (rawTextToSend.length === 0) return;

    setVoiceSubmitting(true);
    try {
      if (!useAppStore.getState().activeVoiceSessionId) {
        if (!checkCallReady()) return;
        const startTransport = effectiveVoiceChannel.transport;
        const scenarioPayload = getScenarioStartPayload();
        if (activeBook?.id) {
          await startBookChapterVoicePractice({
            bookId: activeBook.id,
            bookTitle: activeBook.title,
            chapterId: activeChapterId,
            chapterTitle: activeChapterTitle,
            cardId: currentDoc?.id ?? null,
            focusKnowledgeId: currentDoc?.id ?? null,
            loadedKnowledgeIds: getLoadedKnowledgeIdsForStart(),
            bookScope: voiceBookScope,
            voiceMode: 'doc_quiz',
            transport: startTransport,
            topicId: voiceTopicId,
            enableLiveCoachingTips: voiceLiveCoachingEnabled,
            enableMicrophone: false,
            isDemo: false,
            ...scenarioPayload,
          });
        } else {
          await startVoiceSession({
            voiceMode,
            loadedKnowledgeIds: getLoadedKnowledgeIdsForStart(),
            ...getBookTargetStartOptions(),
            bookScope: voiceBookScope,
            transport: startTransport,
            topicId: voiceTopicId,
            enableLiveCoachingTips: voiceLiveCoachingEnabled,
            enableMicrophone: false,
            isDemo: false,
            ...scenarioPayload,
          });
        }
      }
      if (!useAppStore.getState().activeVoiceSessionId) return;
      const shouldForceAskBook =
        clearTarget === 'keyboard' && askBookQuestionMode;
      const sentReply = await sendVoiceText(
        rawTextToSend,
        undefined,
        shouldForceAskBook ? { forceAskBookQuestion: true } : undefined
      );
      if (clearTarget === 'keyboard' && overrideText === undefined) {
        setCustomSpokenInput('');
      } else if (clearTarget === 'pending') {
        setPendingClipNoteInput('');
      }
      if (shouldForceAskBook && sentReply !== null) {
        setAskBookQuestionMode(false);
      }
    } finally {
      setVoiceSubmitting(false);
    }
  };

  // ---- Hold-to-speak & System Cancel Safety (Tested in tests/ai/aiAndVoice.test.ts) ----
  const handleSystemCancelHoldGesture = useCallback(() => {
    holdGestureIdRef.current += 1;
    detachWebHoldReleaseListeners();
    isHoldPressedRef.current = false;
    isStartingHoldRef.current = false;
    pendingReleaseOnStartRef.current = false;
    holdPressDownAtRef.current = null;
    holdStartResolvedRef.current = false;
    holdStartPromiseRef.current = null;
    tapToggleActiveRef.current = false;
    stoppingTapToggleRef.current = false;
    setIsTapRecordingMode(false);
    setVoiceSubmitting(false);
    void cancelHoldToSpeak();
  }, [cancelHoldToSpeak, detachWebHoldReleaseListeners]);

  const finalizeHoldRelease = useCallback(() => {
    detachWebHoldReleaseListeners();

    if (stoppingTapToggleRef.current) {
      stoppingTapToggleRef.current = false;
      tapToggleActiveRef.current = false;
      isHoldPressedRef.current = false;
      pendingReleaseOnStartRef.current = false;
      setIsTapRecordingMode(false);
      setVoiceSubmitting(true);
      void releaseHoldToSpeak().finally(() => {
        setVoiceSubmitting(false);
      });
      return;
    }

    if (!isHoldPressedRef.current && holdPressDownAtRef.current === null) {
      return;
    }

    isHoldPressedRef.current = false;
    const downAt = holdPressDownAtRef.current;
    if (downAt === null) return;
    holdPressDownAtRef.current = null;

    const elapsedMs = Date.now() - downAt;
    // 轻点 (<250ms) 顺滑进入「点一下开始说，再点一下发送」模式
    if (elapsedMs < 250) {
      tapToggleActiveRef.current = true;
      setIsTapRecordingMode(true);
      return;
    }

    if (!holdStartResolvedRef.current) {
      pendingReleaseOnStartRef.current = true;
      return;
    }

    const gestureSnapshot = holdGestureIdRef.current;
    setVoiceSubmitting(true);
    void (async () => {
      try {
        const started = await (holdStartPromiseRef.current ??
          Promise.resolve(true));
        if (
          gestureSnapshot === holdGestureIdRef.current &&
          started &&
          useAppStore.getState().isHoldRecording
        ) {
          await releaseHoldToSpeak();
        }
      } finally {
        setVoiceSubmitting(false);
      }
    })();
  }, [detachWebHoldReleaseListeners, releaseHoldToSpeak]);

  const attachWebHoldReleaseListeners = useCallback(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') {
      return;
    }
    detachWebHoldReleaseListeners();

    const onGlobalRelease = () => {
      if (!isHoldPressedRef.current && !stoppingTapToggleRef.current) {
        detachWebHoldReleaseListeners();
        return;
      }
      finalizeHoldRelease();
    };

    const onGlobalSystemCancel = () => {
      if (
        !isHoldPressedRef.current &&
        !isStartingHoldRef.current &&
        !stoppingTapToggleRef.current &&
        !tapToggleActiveRef.current &&
        !useAppStore.getState().isHoldRecording
      ) {
        detachWebHoldReleaseListeners();
        return;
      }
      handleSystemCancelHoldGesture();
    };

    window.addEventListener('pointerup', onGlobalRelease, true);
    window.addEventListener('mouseup', onGlobalRelease, true);
    window.addEventListener('touchend', onGlobalRelease, true);
    window.addEventListener('pointercancel', onGlobalSystemCancel, true);
    window.addEventListener('touchcancel', onGlobalSystemCancel, true);

    webHoldReleaseCleanupRef.current = () => {
      window.removeEventListener('pointerup', onGlobalRelease, true);
      window.removeEventListener('mouseup', onGlobalRelease, true);
      window.removeEventListener('touchend', onGlobalRelease, true);
      window.removeEventListener('pointercancel', onGlobalSystemCancel, true);
      window.removeEventListener('touchcancel', onGlobalSystemCancel, true);
    };
  }, [
    detachWebHoldReleaseListeners,
    finalizeHoldRelease,
    handleSystemCancelHoldGesture,
  ]);

  const handleHoldPressIn = () => {
    if (!isLiveSessionActive && !checkCallReady()) return;
    if (voiceSubmitting || storeVoiceSubmitting || isStartingHoldRef.current) {
      return;
    }

    if (isHoldRecording && tapToggleActiveRef.current) {
      stoppingTapToggleRef.current = true;
      isHoldPressedRef.current = true;
      attachWebHoldReleaseListeners();
      return;
    }
    if (isHoldRecording) return;

    const gestureId = ++holdGestureIdRef.current;
    isStartingHoldRef.current = true;
    isHoldPressedRef.current = true;
    pendingReleaseOnStartRef.current = false;
    stoppingTapToggleRef.current = false;
    tapToggleActiveRef.current = false;
    setIsTapRecordingMode(false);
    setVoiceReviewed(false);
    setLastFinishedSession(null);
    setLastFinishNotice(null);

    holdPressDownAtRef.current = Date.now();
    holdStartResolvedRef.current = false;
    attachWebHoldReleaseListeners();

    const startPromise = startHoldToSpeak({
      voiceMode: activeBook?.id ? 'doc_quiz' : voiceMode,
      loadedKnowledgeIds: getLoadedKnowledgeIdsForStart(),
      ...getBookTargetStartOptions(),
      bookScope: voiceBookScope,
      ...getScenarioStartPayload(),
      transport: isLiveSessionActive
        ? undefined
        : hasLocalOnlyTarget
          ? 'device_speech'
          : effectiveVoiceChannel.transport,
      topicId: voiceTopicId,
      enableLiveCoachingTips: voiceLiveCoachingEnabled,
      isDemo: isLiveSessionActive ? voiceIsDemo : false,
    });
    holdStartPromiseRef.current = startPromise;

    void startPromise.then((started) => {
      if (gestureId !== holdGestureIdRef.current) return;
      isStartingHoldRef.current = false;
      holdStartResolvedRef.current = true;
      if (!started) {
        detachWebHoldReleaseListeners();
        isHoldPressedRef.current = false;
        pendingReleaseOnStartRef.current = false;
        holdPressDownAtRef.current = null;
        tapToggleActiveRef.current = false;
        stoppingTapToggleRef.current = false;
        setIsTapRecordingMode(false);
        return;
      }

      if (
        pendingReleaseOnStartRef.current &&
        useAppStore.getState().isHoldRecording
      ) {
        pendingReleaseOnStartRef.current = false;
        setVoiceSubmitting(true);
        void releaseHoldToSpeak().finally(() => {
          setVoiceSubmitting(false);
        });
      }
    });
  };

  const handleHoldPressOut = (event?: GestureResponderEvent) => {
    if (Platform.OS === 'web' && event) {
      const nativeEvent = event.nativeEvent as unknown as
        | { type?: string; buttons?: number }
        | undefined;
      if (
        nativeEvent &&
        (nativeEvent.type === 'pointercancel' ||
          nativeEvent.type === 'touchcancel')
      ) {
        handleSystemCancelHoldGesture();
        return;
      }
      if (
        nativeEvent &&
        (nativeEvent.type === 'blur' ||
          (typeof nativeEvent.buttons === 'number' &&
            nativeEvent.buttons > 0 &&
            nativeEvent.type !== 'pointerup' &&
            nativeEvent.type !== 'mouseup' &&
            nativeEvent.type !== 'touchend'))
      ) {
        return;
      }
    }
    finalizeHoldRelease();
  };

  const handleCancelHold = () => {
    handleSystemCancelHoldGesture();
  };

  const handleGeminiLivePrimaryAction = async () => {
    if (voiceSubmitting || voiceStatus === 'connecting') return;
    if (!isLiveSessionActive) {
      await handleStartSession();
      return;
    }
    if (voiceCapturePaused) {
      await handleResumeVoiceCapture();
      return;
    }
    if (!voiceMicActive) {
      setVoiceSubmitting(true);
      try {
        await enableLiveMic();
      } finally {
        setVoiceSubmitting(false);
      }
      return;
    }
    if (voiceMuted) {
      toggleVoiceMute();
      return;
    }
    interruptVoice();
    if (voiceStatus !== 'speaking') {
      showToast('正在听你说，直接开口即可', 'info');
    }
  };

  const handlePauseVoiceCapture = async () => {
    if (voiceSubmitting) return;
    setVoiceSubmitting(true);
    try {
      await pauseVoiceCapture();
      showToast('已暂停收音，点击「继续」恢复', 'info');
    } finally {
      setVoiceSubmitting(false);
    }
  };

  const handleResumeVoiceCapture = async () => {
    if (voiceSubmitting) return;
    setVoiceSubmitting(true);
    try {
      const ok = await resumeVoiceCapture();
      if (ok) {
        showToast('已恢复收音，正在听你说', 'info');
      }
    } finally {
      setVoiceSubmitting(false);
    }
  };

  const handleFinishVoice = async () => {
    if (finishing || !isLiveSessionActive || isHoldRecording) return;
    setFinishing(true);
    Keyboard.dismiss();
    setVoiceSubmitting(true);
    try {
      const finished = await finishVoiceSession();
      if (finished) {
        setLastFinishedSession(finished.session);
        setLastFinishNotice(finished.fallbackReason ?? null);
        setVoiceReviewed(true);
        setReviewDetailExpanded(false);
        setShowKeyboardInput(false);
        setAskBookQuestionMode(false);
        setPendingClipNoteInput('');
      }
    } finally {
      setVoiceSubmitting(false);
      setFinishing(false);
    }
  };

  useEffect(() => {
    if (Platform.OS !== 'android' || !isGeminiLiveSession) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!useAppStore.getState().voiceScreenFocused) return false;
      if (showKeyboardInput) {
        Keyboard.dismiss();
        setShowKeyboardInput(false);
      } else {
        void handleFinishVoice();
      }
      return true;
    });
    return () => back.remove();
  }, [isGeminiLiveSession, showKeyboardInput, finishing, activeVoiceSessionId]);

  const handleRetryPendingVoiceClip = async () => {
    if (
      voiceSubmitting ||
      storeVoiceSubmitting ||
      !pendingVoiceClip?.audioBase64
    ) {
      return;
    }
    setVoiceSubmitting(true);
    try {
      await retryPendingVoiceClip();
    } finally {
      setVoiceSubmitting(false);
    }
  };

  const handleSendPendingClipAsText = async (overrideText?: string) => {
    if (voiceSubmitting || storeVoiceSubmitting || !pendingVoiceClip) {
      return;
    }
    const textToSend = (
      overrideText ??
      (pendingClipNoteInput.trim() ||
        pendingVoiceClip.recognizedText?.trim() ||
        '')
    ).trim();
    if (!textToSend) {
      return;
    }
    if (!useAppStore.getState().activeVoiceSessionId) {
      await handleSendVoiceText(textToSend, 'pending');
      return;
    }
    setVoiceSubmitting(true);
    try {
      const ok = await sendPendingClipAsText(textToSend);
      if (ok) {
        setPendingClipNoteInput('');
      }
    } finally {
      setVoiceSubmitting(false);
    }
  };

  const handleDiscardPendingVoiceClip = () => {
    discardPendingVoiceClip();
    setPendingClipNoteInput('');
  };

  const handlePracticeAgainFromReview = (targetSentence?: string) => {
    interruptVoice();
    resetVoiceReviewState();
    setVoiceReviewed(false);
    setReviewDetailExpanded(false);
    setLastFinishedSession(null);
    setLastFinishNotice(null);
    setCustomSpokenInput('');
    setPendingClipNoteInput('');
    setShowKeyboardInput(false);
    setAskBookQuestionMode(false);
    const cleanTarget = targetSentence?.trim() ?? '';
    setRetryTargetSentence(cleanTarget.length > 0 ? cleanTarget : null);
    setChannel('voice');
    showToast('已保留当前书籍与场景，可以直接开口再试一次', 'info');
  };

  const handleCompleteDialogueAndAdvance = () => {
    interruptVoice();
    resetVoiceReviewState();
    setVoiceReviewed(false);
    setReviewDetailExpanded(false);
    setRetryTargetSentence(null);
    setLastFinishedSession(null);
    setLastFinishNotice(null);
    setCustomSpokenInput('');
    setPendingClipNoteInput('');
    setShowKeyboardInput(false);
    setAskBookQuestionMode(false);
    // 完成后自动切到本书下一个新场景，避免重复卡在同一题
    handleShuffleScenario();
  };

  const handleContinueInterruptedSession = async () => {
    if (voiceSubmitting || storeVoiceSubmitting || preflight.current || !interruptedVoiceSession || !checkCallReady()) return;
    if (interruptedVoiceSession.wasVoiceCall && !(await allowCallMicrophone())) return;
    if (useAppStore.getState().interruptedVoiceSession !== interruptedVoiceSession) return;
    setVoiceSubmitting(true);
    setVoiceReviewed(false);
    setReviewDetailExpanded(false);
    setLastFinishedSession(null);
    setLastFinishNotice(null);
    try {
      await continueInterruptedVoiceSession();
    } finally {
      setVoiceSubmitting(false);
    }
  };

  const handleSaveInterruptedSession = async () => {
    if (voiceSubmitting || !interruptedVoiceSession) return;
    setVoiceSubmitting(true);
    try {
      await saveInterruptedVoiceSession({ preferOfflineReview: true });
      const stateAfter = useAppStore.getState();
      if (!stateAfter.interruptedVoiceSession && (stateAfter.lastVoiceReview || stateAfter.voiceTranscript.length > 0)) {
        setLastFinishedSession(stateAfter.lastFinishedVoiceSession);
        setLastFinishNotice(null);
        setVoiceReviewed(true);
        setReviewDetailExpanded(false);
      }
    } finally {
      setVoiceSubmitting(false);
    }
  };

  const handleOpenOnlineReviewConfirm = async () => {
    if (!lastFinishedSession || onlineReviewLoading) return;
    setOnlineReviewLoading(true);
    try {
      const preview = await getVoiceOnlineReviewPreview(lastFinishedSession.id);
      setOnlineReviewPreview(preview);
      setOnlinePreviewExpanded(false);
      setOnlineReviewModalOpen(true);
    } catch {
      showToast('获取在线复盘预览失败，请检查模型配置', 'error');
    } finally {
      setOnlineReviewLoading(false);
    }
  };

  const handleConfirmOnlineReview = async () => {
    if (
      !onlineReviewPreview ||
      onlineReviewPreview.blockedByLocalOnly ||
      !onlineReviewPreview.canSendOnline ||
      !onlineReviewPreview.targetEndpoint ||
      onlineReviewLoading
    ) {
      return;
    }
    setOnlineReviewLoading(true);
    try {
      const upgraded = await finishVoiceSession({
        sessionId: onlineReviewPreview.sessionId,
        allowOnlineReview: {
          confirmEndpointId: onlineReviewPreview.targetEndpoint.id,
          preview: onlineReviewPreview,
        },
      });
      if (upgraded && useAppStore.getState().lastFinishedVoiceSession?.id === upgraded.session.id) {
        setLastFinishedSession(upgraded.session);
        setLastFinishNotice(upgraded.fallbackReason ?? null);
      }
      setOnlineReviewModalOpen(false);
    } finally {
      setOnlineReviewLoading(false);
    }
  };

  const handleOpenSourceQuote = (
    cardId: string,
    options?: {
      excerptCandidates?: readonly (string | null | undefined)[];
      fallbackTitle?: string;
    }
  ) => {
    const kb = knowledgeItems.find((k) => k.id === cardId) ?? null;
    const snippet = lastAdvisorSnippets.find((s) => s.id === cardId) ?? null;
    const rawImportedText = kb?.rawSourceText?.trim() ? kb.rawSourceText : null;
    const lifeCaseText = kb?.lifeCase?.trim() ?? '';
    const curatedBookText =
      !rawImportedText && lifeCaseText
        ? [
            `【生活案例】\n${lifeCaseText}`,
            kb?.coreMechanism?.trim()
              ? `【核心原理】\n${kb.coreMechanism.trim()}`
              : '',
            kb?.exampleDialogue?.trim()
              ? `【示范表达】\n${kb.exampleDialogue.trim()}`
              : '',
          ]
            .filter(Boolean)
            .join('\n\n')
        : null;
    const effectiveRawSourceText = rawImportedText ?? curatedBookText;
    const highlightExcerpt = resolveBestHighlightExcerpt(
      effectiveRawSourceText,
      [
        ...(options?.excerptCandidates ?? []),
        snippet?.summary,
        snippet?.mantra,
        snippet?.coreMechanism,
        kb?.lifeCase,
        kb?.mantra,
        kb?.exampleDialogue,
        kb?.summary,
      ]
    );
    const summaryFallback =
      [
        rawImportedText && lifeCaseText ? `生活案例：${lifeCaseText}` : '',
        kb?.summary?.trim() || snippet?.summary?.trim() || '',
        kb?.mantra?.trim() || snippet?.mantra?.trim()
          ? `口诀：${(kb?.mantra ?? snippet?.mantra ?? '').trim()}`
          : '',
      ]
        .filter(Boolean)
        .join('\n') || null;
    const bookTitle = kb?.bookTitle?.trim() || null;
    const chapterTitle = kb?.chapterTitle?.trim() || null;
    const sectionLabel = bookTitle
      ? chapterTitle
        ? `《${bookTitle}》· ${chapterTitle}`
        : `《${bookTitle}》`
      : kb?.sectionTitle?.trim() || kb?.sourceLabel?.trim() || null;

    setSourceQuoteTarget({
      cardId,
      cardTitle:
        kb?.title ?? snippet?.title ?? options?.fallbackTitle ?? '知识出处',
      bookId: kb?.bookId?.trim() || null,
      bookTitle,
      chapterId: kb?.chapterId?.trim() || null,
      chapterTitle,
      sectionLabel,
      rawSourceText: effectiveRawSourceText,
      highlightExcerpt,
      summaryFallback,
    });
  };

  const handlePracticeFromSourceQuote = () => {
    if (!sourceQuoteTarget) return;
    const kb = knowledgeItems.find((k) => k.id === sourceQuoteTarget.cardId);
    const targetBookId = kb?.bookId?.trim() || sourceQuoteTarget.bookId;
    if (targetBookId) {
      void selectDialogueBookTarget(
        {
          bookId: targetBookId,
          bookTitle:
            kb?.bookTitle?.trim() ||
            sourceQuoteTarget.bookTitle ||
            sourceQuoteTarget.cardTitle,
          chapterId: kb?.chapterId?.trim() || sourceQuoteTarget.chapterId,
          chapterTitle:
            kb?.chapterTitle?.trim() || sourceQuoteTarget.chapterTitle,
          cardId: sourceQuoteTarget.cardId,
        },
        'section_only'
      );
    }
    setSourceQuoteTarget(null);
    setChannel('voice');
    setVoiceReviewed(false);
    if (kb?.exampleDialogue?.trim()) {
      setRetryTargetSentence(kb.exampleDialogue.trim());
    }
    showToast(`已切到《${sourceQuoteTarget.cardTitle}》，开口练一句吧`, 'info');
  };

  const handleReuseFavoriteReply = (fav: FavoriteReplyItem) => {
    setHistoryDrawerOpen(false);
    if (fav.cardId) {
      const matchedKb = knowledgeItems.find((k) => k.id === fav.cardId);
      if (matchedKb?.bookId) {
        void selectDialogueBookTarget(
          {
            bookId: matchedKb.bookId,
            bookTitle: matchedKb.bookTitle?.trim() || matchedKb.title,
            chapterId: matchedKb.chapterId ?? null,
            chapterTitle: matchedKb.chapterTitle?.trim() || null,
            cardId: matchedKb.id,
          },
          'section_only'
        );
      }
    }
    setRetryTargetSentence(fav.text);
    setVoiceReviewed(false);
    setReviewDetailExpanded(false);
    setLastFinishedSession(null);
    setLastFinishNotice(null);
    setChannel('voice');
    showToast('已载入收藏句，直接开口打磨这一句吧', 'info');
  };

  // ---- Quiet Text Handlers ----
  const selectedProfile = useMemo(
    () => careProfiles.find((p) => p.id === advisorProfileId) ?? null,
    [careProfiles, advisorProfileId]
  );

  useEffect(() => {
    if (!selectedProfile) {
      setFieldEdits({});
      return;
    }
    setFieldEdits({
      relationship: selectedProfile.relationship,
      likes: selectedProfile.likes,
      dislikesTaboos: selectedProfile.dislikesTaboos,
      careDetails: selectedProfile.careDetails,
      recentEvents: selectedProfile.recentEvents,
    });
  }, [selectedProfile]);

  const composedPreviewSummary = useMemo(() => {
    if (!selectedProfile || advisorSelectedFields.length === 0) return '';
    return advisorSelectedFields
      .map((field) => {
        const val = (fieldEdits[field] ?? '').trim();
        if (!val) return '';
        return `${PROFILE_FIELD_LABELS[field]}：${val}`;
      })
      .filter(Boolean)
      .join('；');
  }, [selectedProfile, advisorSelectedFields, fieldEdits]);

  const previewOverLimit =
    composedPreviewSummary.length > MAX_PROFILE_DRAFT_LENGTH;

  const handleStartRoleplay = async (presetId: string, confirmed?: TextDelivery) => {
    if (roleplayLoading) return;
    if (hasLocalOnlyTarget || currentDoc?.localOnly) { setSectionConsent(true); return; }
    if (!isTextOnlineReady || !activeEndpoint) { setSetupChannel('text'); return; }
    const approval = confirmed ?? textDelivery(activeEndpoint, currentDoc);
    if (!confirmed && currentDoc?.source === 'user') {
      setChatApproval({preset: presetId, delivery: approval});
      return;
    }
    setChatApproval(null);
    const previous = useAppStore.getState().activeRoleplaySession?.id;
    await startRoleplay(presetId, false, currentDoc?.id, approval);
    const state = useAppStore.getState();
    if (state.activeRoleplaySession?.id && previous !== state.activeRoleplaySession.id &&
        state.voiceScreenFocused && state.voiceQuietTextMode) {
      router.push('/coach/session' as Href);
    }
  };

  const handleOpenAdvisorPreview = () => {
    if (!isTextOnlineReady || !activeEndpoint) { setSetupChannel('text'); return; }
    if (!advisorQuestion.trim()) {
      showToast('先粘贴对方的话或描述一个沟通场景吧', 'info');
      return;
    }
    setAdvisorApproval(textDelivery(activeEndpoint, hasLocalOnlyTarget || currentDoc?.localOnly ? null : currentDoc));
    setPreviewModalOpen(true);
  };

  const handleTogglePreviewField = (field: ProfileDraftField) => {
    const exists = advisorSelectedFields.includes(field);
    setAdvisorSelectedFields(
      exists
        ? advisorSelectedFields.filter((f) => f !== field)
        : [...advisorSelectedFields, field]
    );
  };

  const handleConfirmAdvisorSend = async () => {
    if (previewOverLimit || !advisorApproval || advisorLoading) return;
    if (selectedProfile && composedPreviewSummary.length > 0) {
      confirmAdvisorProfileSummary(composedPreviewSummary);
    } else {
      clearAdvisorProfileSummary();
    }
    setPreviewModalOpen(false);
    try {
      await requestAdvisorReply({
        approval: advisorApproval,
        question: advisorQuestion.trim(),
        intent: advisorIntent,
      });
    } catch {
      // 错误提示由 Store Toast 处理
    }
  };

  const handleCopyReply = async (text: string, tier: AdvisorReplyTier) => {
    const copied = await copyTextToClipboard(text);
    if (copied) {
      setCopiedAdvisorTier(tier);
      if (copiedTierTimerRef.current) clearTimeout(copiedTierTimerRef.current);
      copiedTierTimerRef.current = setTimeout(() => {
        setCopiedAdvisorTier(null);
      }, 1800);
      showToast('已复制回复，可直接粘贴使用', 'success');
      return;
    }
    setCopiedAdvisorTier(null);
    showToast('暂时无法复制，请长按文字手动复制', 'error');
  };

  const resolvedAdvisorCitationItems = useMemo<KnowledgeItem[]>(() => {
    if (!lastAdvisorResult) return [];
    return lastAdvisorResult.citedKnowledgeIds
      .map((id) => knowledgeItems.find((k) => k.id === id))
      .filter((k): k is KnowledgeItem => Boolean(k));
  }, [lastAdvisorResult, knowledgeItems]);

  const resolvedAdvisorCitations = useMemo(
    () =>
      resolvedAdvisorCitationItems.map((k) => ({
        id: k.id,
        title: formatCardCitationTitleWithoutGuillemets(k),
      })),
    [resolvedAdvisorCitationItems]
  );

  // ---- Derived Review & Controls State ----
  const isVoiceBusy = voiceSubmitting || storeVoiceSubmitting;
  const primaryButtonDisabled = Boolean(
    (isVoiceBusy || voiceStatus === 'connecting') && !isHoldRecording
  );
  const holdButtonBusyVisual = Boolean(
    isVoiceBusy && !isHoldRecording && !isHoldPressedRef.current
  );

  const activeControlLabel = useMemo(() => {
    if (voiceCapturePaused && isLiveSessionActive) return '继续对话';
    if (isHoldRecording) {
      const timerStr = formatTimer(holdRecordingSec);
      const hint = isTapRecordingMode ? '点此发送' : '松开发送';
      return `收音 ${timerStr} · ${hint}`;
    }
    if (isVoiceBusy || voiceStatus === 'connecting') {
      if (voiceStatus === 'connecting') return '正在连接…';
      if (isTurnAudioMode && !isEffectiveOfflineChannel) {
        return '正在上传思考…';
      }
      return isRealtimeVoiceMode ? '正在连接…' : '翻书思考中…';
    }
    if (isRealtimeVoiceMode) {
      if (!isLiveSessionActive) return hasVoiceError ? '重新连接' : '开始对话';
      if (!voiceMicActive) return '开启麦克风';
      if (voiceMuted) return '继续对话';
      return '正在听你说 · 点此打断';
    }
    return isLiveSessionActive ? '按住或轻点说话' : '开始对话';
  }, [
    voiceCapturePaused,
    isLiveSessionActive,
    isHoldRecording,
    holdRecordingSec,
    isTapRecordingMode,
    isVoiceBusy,
    voiceStatus,
    isTurnAudioMode,
    isEffectiveOfflineChannel,
    isRealtimeVoiceMode,
    hasVoiceError,
    voiceMicActive,
    voiceMuted,
  ]);

  const firstRecordedUserAudio = useMemo(() => {
    const primaryOriginal = lastVoiceReview?.rewrites[0]?.original?.trim() ?? '';
    if (primaryOriginal) {
      const matched = voiceTranscript.find(
        (entry) =>
          entry.role === 'user' &&
          Boolean(entry.audioUri?.trim()) &&
          (entry.text.includes(primaryOriginal) ||
            primaryOriginal.includes(entry.text.trim()))
      );
      if (matched?.audioUri) return matched;
    }
    return (
      voiceTranscript.find(
        (entry) => entry.role === 'user' && Boolean(entry.audioUri?.trim())
      ) ?? null
    );
  }, [lastVoiceReview, voiceTranscript]);

  const recommendedKnowledgeForReview = useMemo(() => {
    if (!lastVoiceReview?.recommendedKnowledgeId) return null;
    const found = knowledgeItems.find(
      (k) => k.id === lastVoiceReview.recommendedKnowledgeId
    );
    return found
      ? {
          id: found.id,
          title: formatCardCitationTitleWithoutGuillemets(found),
          mastery: found.mastery,
        }
      : null;
  }, [lastVoiceReview, knowledgeItems]);

  const reviewCitedKnowledgeItems = useMemo<KnowledgeItem[]>(() => {
    const idSet = new Set<string>();
    if (lastVoiceReview?.recommendedKnowledgeId) {
      idSet.add(lastVoiceReview.recommendedKnowledgeId);
    }
    for (const id of voiceCitedKnowledgeIds) idSet.add(id);
    if (lastFinishedSession) {
      for (const id of lastFinishedSession.citedKnowledgeIds) idSet.add(id);
    }
    const items: KnowledgeItem[] = [];
    for (const id of idSet) {
      const found = knowledgeItems.find((k) => k.id === id);
      if (found) items.push(found);
    }
    return items.slice(0, 3);
  }, [
    lastVoiceReview?.recommendedKnowledgeId,
    voiceCitedKnowledgeIds,
    lastFinishedSession,
    knowledgeItems,
  ]);

  const hasRetryablePendingAudioClip = Boolean(
    pendingVoiceClip?.audioBase64 &&
      (voiceTransport === 'turn_audio' ||
        effectiveVoiceChannel.transport === 'turn_audio')
  );

  const pendingClipRecognizedText =
    pendingVoiceClip?.recognizedText?.trim() ?? '';
  const pendingClipTextCandidate =
    pendingClipNoteInput.trim() || pendingClipRecognizedText;
  const hasSendablePendingClipText = Boolean(
    pendingVoiceClip && pendingClipTextCandidate.length > 0
  );

  const canSendTextTurn = Boolean(
    !isReviewedState && !voiceSubmitting && customSpokenInput.trim().length > 0
  );
  const canSendPendingClipNote = Boolean(
    pendingVoiceClip &&
      !voiceSubmitting &&
      !storeVoiceSubmitting &&
      pendingClipNoteInput.trim().length > 0
  );

  const currentTopicLabel = activeBook?.title || resolvedScenario.tag;

  // =========================================================================
  // Reusable UI Blocks
  // =========================================================================

  const silkPillWeb =
    Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(18px) saturate(145%)',
          WebkitBackdropFilter: 'blur(18px) saturate(145%)',
          boxShadow: isObsidianTheme
            ? '0 6px 18px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.12)'
            : '0 4px 12px rgba(24, 36, 30, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
        } as Record<string, unknown>)
      : null;

  const sourceBoxThemeStyle = {
    backgroundColor: activePalette.surfaceTranslucent,
    borderColor: activePalette.specularRim,
    borderWidth: 1,
    ...(Platform.OS === 'web'
      ? ({
          backdropFilter: 'blur(20px) saturate(145%)',
          WebkitBackdropFilter: 'blur(20px) saturate(145%)',
          boxShadow: isObsidianTheme
            ? '0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.11)'
            : '0 8px 24px rgba(24, 36, 30, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.9)',
        } as object)
      : {}),
  };
  const switchBookFg = isObsidianTheme ? '#0B1311' : '#FFFFFF';

  const sourceBoxBlock = (
    <View
      style={[
        styles.sourceBox,
        isCompact && styles.sourceBoxCompact,
        silkGlassWeb,
        sourceBoxThemeStyle,
      ]}
    >
      <Pressable
        onPress={() => {
          if (activeBook?.id) {
            handleOpenBookPage(activeBook.id, currentDoc?.id ?? null);
          } else {
            setBookPickerOpen(true);
          }
        }}
        accessibilityRole="button"
        accessibilityLabel={
          activeBook
            ? `查看当前依据书籍《${activeBook.title}》`
            : '选择对话依据书籍'
        }
        style={({ pressed }) => [
          styles.sourceBoxBookPressable,
          isCompact && styles.sourceBoxBookPressableCompact,
          pressed && styles.btnPressed,
        ]}
      >
        <Animated.View
          style={{
            transform: [{ scale: bookLandScale }, { translateY: bookLandY }],
          }}
        >
          <DawnMiniBookCover
            coverUri={activeBook?.coverUri}
            coverColor={activeBook?.coverColor ?? '#195E47'}
            title={activeBook?.title ?? '晴语'}
            localOnly={hasLocalOnlyTarget}
            compact={isCompact}
          />
        </Animated.View>
        <View style={styles.sourceBoxCopy}>
          <View style={styles.sourceBoxTitleRow}>
            <Text
              {...DAWN_SERIF_WEB_ATTR}
              style={[
                styles.sourceBoxTitle,
                isCompact && styles.sourceBoxTitleCompact,
                { color: activePalette.ink },
              ]}
              numberOfLines={1}
            >
              {activeBook ? activeBook.title : '选择一本书开始对话'}
            </Text>
          </View>
          <View style={styles.sourceBoxChapterRow}>
            <Text style={[styles.sourceBoxChapter, { color: activePalette.muted }]} numberOfLines={1}>
              {!activeBook
                ? '点右侧「换书」挑选书籍，或直接自由对话'
                : activeChapterTitle.trim() === activeBook.title.trim()
                  ? '第 1 章 · 本节对话'
                  : activeChapterTitle || '第 1 章'}
            </Text>
          </View>
        </View>
      </Pressable>

      <View style={styles.sourceBoxActions}>
        {activeBook && activeBook.chapters.length > 0 ? (
          <Pressable
            onPress={() => {
              setBookPickerSelectedBookId(activeBook.id);
              setBookPickerOpen(true);
            }}
            hitSlop={resolveTouchHitSlop(36)}
            accessibilityRole="button"
            accessibilityLabel={`选择《${activeBook.title}》章节`}
            style={({ pressed }) => [
              styles.switchChapterBtn,
              isCompact && styles.switchChapterBtnCompact,
              {
                backgroundColor: activePalette.pineSoft,
                borderColor: activePalette.pineBorder,
              },
              pressed && styles.btnPressed,
            ]}
          >
            <Text style={[styles.switchChapterBtnText, { color: activePalette.pine }]}>选章</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => {
            setBookPickerSelectedBookId(null);
            setBookPickerOpen(true);
          }}
          hitSlop={resolveTouchHitSlop(36)}
          accessibilityRole="button"
          accessibilityLabel="换一本书"
          style={({ pressed }) => [
            styles.switchBookBtn,
            isCompact && styles.switchBookBtnCompact,
            { backgroundColor: activePalette.pine },
            pressed && styles.btnPressed,
          ]}
        >
          <LinkBookIcon size={12} color={switchBookFg} strokeWidth={2.1} />
          <Text style={[styles.switchBookBtnText, { color: switchBookFg }]}>换书 ▾</Text>
        </Pressable>
      </View>
    </View>
  );

  const liveScript = script && !showKeyboardInput && !interruptedVoiceSession ?
    <ReadingScript text={script.passage} /> : null;
  const boundPassageBannerBlock =
    matchedBoundPassage && !isReviewedState && !(script && isGeminiLiveSession && isLiveSessionActive) ? (
      <View style={styles.passageCard} accessibilityRole="summary">
        <View style={styles.passageHeadRow}>
          <View style={styles.passageTitleWrap}>
            <Text style={styles.passageLabel}>{script ? '跟读原文' : '选段练习'}</Text>
            {matchedBoundPassage.localOnly &&
            (!hasLocalOnlyTarget || channel === 'text') ? (
              <View style={styles.localTag}>
                <LockIcon size={10} color={activePalette.pine} />
                <Text style={styles.localTagText}>仅本机</Text>
              </View>
            ) : null}
            {matchedBoundPassage.bookTitle ? (
              <Text style={styles.passageMeta} numberOfLines={1}>
                《{matchedBoundPassage.bookTitle}》
                {matchedBoundPassage.chapterTitle
                  ? ` · ${matchedBoundPassage.chapterTitle}`
                  : ''}
              </Text>
            ) : null}
          </View>
          <View style={styles.passageActionsRow}>
            <Pressable
              onPress={() => setPassageExpanded((prev) => !prev)}
              accessibilityRole="button"
              accessibilityLabel={passageExpanded ? '收起已绑定选段' : '展开已绑定选段'}
              style={({ pressed }) => [
                styles.passageToggleBtn,
                pressed && styles.btnPressed,
              ]}
            >
              <Text style={styles.passageToggleText}>
                {passageExpanded ? '收起' : '展开'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void clearActivePracticePassage()}
              accessibilityRole="button"
              accessibilityLabel="清除选段"
              style={({ pressed }) => [
                styles.passageClearBtn,
                pressed && styles.btnPressed,
              ]}
            >
              <Text style={styles.passageClearText}>{isCompact ? '清除' : '清除选段'}</Text>
            </Pressable>
          </View>
        </View>
        <Text
          style={styles.passageQuote}
          numberOfLines={passageExpanded ? undefined : 2}
        >
          「{matchedBoundPassage.passage}」
        </Text>
      </View>
    ) : null;

  const privacyStatusBannerBlock = showLocalOnlyVoiceNotice ? (
    <View style={styles.privacyBanner} accessibilityRole="text">
      <ShieldIcon size={13} color={PINE_GREEN} />
      <Text style={styles.privacyBannerText} numberOfLines={1}>
        {hasLocalOnlyTarget
          ? '已开启离线保护，内容不上传'
          : voiceForcedOfflineForLocalOnly && voiceLocalOnlyNotice?.trim()
            ? voiceLocalOnlyNotice.trim()
            : '当前为离线练习模式，内容不上传'}
      </Text>
      <Pressable
        onPress={handleAdjustLocalOnlyPermission}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={
          hasLocalOnlyTarget
            ? '调整这本书的在线对话权限'
            : '前往查看语音通道设置'
        }
        style={({ pressed }) => [
          styles.privacyActionLink,
          pressed && styles.btnPressed,
        ]}
      >
        <Text style={styles.privacyActionLinkText} numberOfLines={1}>
          {hasLocalOnlyTarget ? '调整权限 ›' : '语音设置 ›'}
        </Text>
      </Pressable>
    </View>
  ) : showActiveOnlineChannelTag ? (
      <View style={styles.onlineChannelBanner} accessibilityRole="text">
        <SoundWaveIcon size={12} color={WARM_ORANGE} />
        <Text style={styles.onlineChannelBannerText} numberOfLines={2}>
          当前活跃通道：{effectiveVoiceChannel.transportLabel}（
          {effectiveVoiceChannel.endpointName}）
        </Text>
      </View>
    ) : null;

  const interruptedCardBlock =
    interruptedVoiceSession && !isLiveSessionActive ? (
      <View style={styles.reconnect}>
        <View style={styles.recoveryHeadRow}>
          <Text style={styles.recoverTitle}>通话已中断 · {formatTimer(interruptedVoiceSession.durationSec)}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="退出本次通话" hitSlop={8}
            disabled={voiceSubmitting} onPress={() => {
              Keyboard.dismiss();
              dismissInterruptedVoiceSession();
              setShowKeyboardInput(false);
            }}>
            <Text style={styles.recoveryMeta}>退出</Text>
          </Pressable>
        </View>
        <Text style={styles.recoveryBody} numberOfLines={3}>
          {voiceErrorMessage && voiceErrorMessage !== interruptedVoiceSession.reason
            ? getCompactVoiceErrorBody(voiceErrorMessage)
            : interruptedVoiceSession.wasVoiceCall
              ? '麦克风已关闭。重新接通后会开麦，并向原服务发送脱敏后的最后一句话。'
              : '重新连接后继续文字对话，麦克风会保持关闭。'}
        </Text>
        <View style={styles.recoveryActions}>
          <Pressable accessibilityRole="button" disabled={voiceSubmitting} style={styles.resumeBtn}
            onPress={() => void handleContinueInterruptedSession()}>
            <Text style={styles.resumeText}>{voiceSubmitting ? '请稍候…' : '重新接通'}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={voiceSubmitting}
            style={[
              styles.resumeBtn,
              {
                backgroundColor: activePalette.pineSoft,
                borderWidth: 1,
                borderColor: activePalette.pineBorder,
              },
            ]}
            onPress={() => void handleSaveInterruptedSession()}>
            <Text style={[styles.resumeText, { color: activePalette.pine }]}>保存记录</Text>
          </Pressable>
        </View>
      </View>
    ) : null;

  const voiceErrorCardBlock = hasVoiceError && !interruptedVoiceSession ? (
    <PaperCard variant="warm" style={styles.recoveryCard}>
      <View style={styles.recoveryHeadRow}>
        <Badge label="语音异常" tone="danger" />
        <Text style={styles.errorTitle}>
          {getVoiceErrorTitle(voiceErrorMessage ?? '', isNarrowPhone)}
        </Text>
      </View>
      <Text style={styles.recoveryBody}>
        {getCompactVoiceErrorBody(
          voiceErrorMessage ?? '语音通道启动失败，请检查权限或端点配置。'
        )}
      </Text>
      <View style={styles.recoveryActions}>
        {hasRetryablePendingAudioClip ? (
          <>
            <GhostButton
              label="重试发送原声"
              tone="warm"
              onPress={() => void handleRetryPendingVoiceClip()}
            />
            {hasSendablePendingClipText ? (
              <GhostButton
                label="改发文字"
                tone="neutral"
                onPress={() =>
                  void handleSendPendingClipAsText(pendingClipTextCandidate)
                }
              />
            ) : null}
            <GhostButton
              label="丢弃重录"
              tone="neutral"
              onPress={handleDiscardPendingVoiceClip}
            />
          </>
        ) : (
          <GhostButton
            label="模型与语音设置"
            tone="warm"
            onPress={() => router.push('/settings' as Href)}
          />
        )}
        {/麦克风|MIC_PERMISSION|microphone/i.test(voiceErrorMessage ?? '')
          ? <GhostButton label="改用打字" tone="sage" onPress={handleToggleChannel} />
          : <GhostButton label="重新配置" tone="sage" onPress={() => openVoiceSetup()} />}
      </View>
    </PaperCard>
  ) : null;

  const idleSpokenQuote = (resolvedScenario.openingLine || resolvedScenario.promptLine1)
    .replace(/^[“「]+|[”」]+$/g, '').trim();
  const dockProps: DockProps = {
    scope: getScopeShortLabel(voiceBookScope),
    bookScope: voiceBookScope,
    onSelectScope: handleSelectScope,
    connected: isRealtimeVoiceReady && isRealtimeVoiceMode,
    privateSection: hasLocalOnlyTarget,
    busy: voiceStatus === 'connecting' || isVoiceBusy,
    retry: hasVoiceError,
    onBookScope: () => setGroundingSheetOpen(true),
    onKeyboard: handleToggleChannel,
    onDial: () => void handleStartSession(),
    onCancel: () => void stopVoiceCaptureOnLeave(),
  };
  const idleFocusStageBlock = (
    <CallHome
      orbStyle={voiceOrbStyle}
      book={sourceBoxBlock}
      notices={<>
        {boundPassageBannerBlock}
        {interruptedCardBlock}
        {voiceErrorCardBlock}
        {exercise === 'recite' && !script?.passage.trim() ? (
          <View style={styles.retryGoalPill}>
            <Text style={styles.retryGoalText} numberOfLines={2}>
              朗读指导需要先选一本有正文的书
            </Text>
            <Pressable
              onPress={() => {
                setBookPickerSelectedBookId(null);
                setBookPickerOpen(true);
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="去选择有正文的书籍"
            >
              <Text style={styles.retryGoalClear}>去选书</Text>
            </Pressable>
          </View>
        ) : null}
        {voiceBookScope === 'book_only' &&
        activeBook &&
        lockedBookCardCount > 0 &&
        !hasLocalOnlyTarget ? (
          <View style={styles.retryGoalPill}>
            <Text style={styles.retryGoalText} numberOfLines={2}>
              本书还有 {lockedBookCardCount} 节为「仅本机」，AI 暂无法检索其他章节
            </Text>
            <Pressable
              disabled={grantingSection}
              onPress={() => void grantWholeBook()}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`允许整本《${activeBook.title}》在线使用`}
            >
              <Text style={styles.retryGoalClear}>
                {grantingSection ? '更新中…' : '允许整本书'}
              </Text>
            </Pressable>
          </View>
        ) : null}
        {retryTargetSentence ? (
          <View style={styles.retryGoalPill}>
            <Text style={styles.retryGoalText} numberOfLines={2}>再试一句「{retryTargetSentence}」</Text>
            <Pressable onPress={() => setRetryTargetSentence(null)} hitSlop={8}
              accessibilityRole="button" accessibilityLabel="清除目标句">
              <Text style={styles.retryGoalClear}>清除</Text>
            </Pressable>
          </View>
        ) : null}
      </>}
      scenarioRole={resolvedScenario.role}
      exercise={exercise}
      onExercise={changeExercise}
      quote={script && !matchedBoundPassage ? script.passage : idleSpokenQuote}
      caption={script && !matchedBoundPassage ? idleSpokenQuote : resolvedScenario.promptLine2?.trim() ?? ''}
      {...dockProps}
      reduceMotion={restMotion}
      compact={Boolean(matchedBoundPassage || hasVoiceError)}
      onShuffle={handleShuffleScenario}
      isCustomScenario={isCustomChapterScenario}
      generatingScenarios={generatingChapterScenarios}
      onGenerateScenarios={
        activeBook && currentDoc
          ? () => void handleGenerateChapterScenarios()
          : undefined
      }
      onPressIn={handleOrbPressIn}
      onPressOut={handleOrbPressOut}
      scale={orbPressScale}
      fade={scenarioFadeAnim}
      offset={scenarioSlideAnim}
      sceneScale={scenarioScaleAnim}
    />
  );

  // ---- Per-Turn Grounding Renderer (Strictly per-turn, ZERO session-wide backfill!) ----
  const renderTurnGrounding = (
    msg: (typeof voiceTranscript)[number],
    turnIdx: number
  ): React.JSX.Element | null => {
    const grounding = msg.turnGrounding ?? null;
    if (!grounding) return null;

    const effectiveKind: TurnGroundingEvidenceKind =
      grounding.evidenceKind ??
      (grounding.status === 'not_found_in_scope'
        ? 'not_found_in_scope'
        : grounding.status === 'scenario_only'
          ? 'scenario_only'
          : grounding.sentToModel === true
            ? 'model_context'
            : 'local_offline');

    // 1) 范围内未命中：正文已说明时直接精简为快捷动作条，避免同轮重复念一遍；正文未说明则保留简短提示
    if (
      effectiveKind === 'not_found_in_scope' ||
      grounding.status === 'not_found_in_scope'
    ) {
      const bodyAlreadyStatesNotFound = hasBodyNotFoundNotice(msg.text);
      const extraNotice = grounding.notice?.trim() ?? '';
      const shortNotice =
        extraNotice.length > 0 &&
        extraNotice !== '当前范围内暂未提到该内容' &&
        extraNotice !== '这一节暂未提到该内容'
          ? extraNotice
          : '';
      const notFoundActionButtons = (
        <View style={styles.notFoundActions}>
          <Pressable
            onPress={() => setGroundingSheetOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="查看当前依据范围"
            style={({ pressed }) => [
              styles.widenScopeBtn,
              pressed && styles.btnPressed,
            ]}
          >
            <Text style={styles.widenScopeBtnText}>查看范围</Text>
          </Pressable>
          {voiceBookScope === 'section_only' ? (
            <Pressable
              onPress={() => handleSelectScope('book_only')}
              accessibilityRole="button"
              accessibilityLabel="放宽到本书"
              style={({ pressed }) => [
                styles.widenScopeBtn,
                pressed && styles.btnPressed,
              ]}
            >
              <Text style={styles.widenScopeBtnText}>放宽到本书</Text>
            </Pressable>
          ) : null}
          {voiceBookScope !== 'all' ? (
            <Pressable
              onPress={() => handleSelectScope('all')}
              accessibilityRole="button"
              accessibilityLabel="切全库"
              style={({ pressed }) => [
                styles.widenScopeBtn,
                pressed && styles.btnPressed,
              ]}
            >
              <Text style={styles.widenScopeBtnText}>切全库</Text>
            </Pressable>
          ) : null}
        </View>
      );

      if (bodyAlreadyStatesNotFound) {
        return (
          <View style={styles.notFoundCompactBar}>{notFoundActionButtons}</View>
        );
      }

      return (
        <View style={styles.notFoundBox}>
          <Text style={styles.notFoundTitle}>
            ℹ️ {shortNotice || '当前范围内暂未提到该内容'}
          </Text>
          {notFoundActionButtons}
        </View>
      );
    }

    // 2) 纯情景示范：诚实标注非原书引文
    if (
      effectiveKind === 'scenario_only' ||
      grounding.status === 'scenario_only'
    ) {
      return (
        <View style={styles.scenarioOnlyCapsule}>
          <Text style={styles.scenarioOnlyCaption}>
            {exercise === 'scene' ? '情景示范 · 非原书引文' : 'AI 练习回复'}
          </Text>
        </View>
      );
    }

    // 3) 有依据来源（tool_retrieved / model_context / local_offline）：默认折叠为紧凑小胶囊，点击展开章节摘录与原书跳转
    const displayCitations: readonly TurnGroundingCitation[] =
      effectiveKind === 'tool_retrieved' &&
      Array.isArray(grounding.toolCitations) &&
      grounding.toolCitations.length > 0
        ? grounding.toolCitations
        : grounding.citations;

    const boundPassageText = grounding.boundPassage?.trim() ?? '';
    if (displayCitations.length === 0 && !boundPassageText) {
      return (
        <View style={styles.scenarioOnlyCapsule}>
          <Text style={styles.scenarioOnlyCaption}>
            {exercise === 'scene' ? '情景示范 · 非原书引文' : 'AI 练习回复'}
          </Text>
        </View>
      );
    }

    const capsuleLabel =
      effectiveKind === 'tool_retrieved'
        ? '📖 本轮检索命中'
        : effectiveKind === 'model_context' && grounding.sentToModel === true
          ? '📖 已提供给 AI 的原书依据'
          : effectiveKind === 'local_offline'
            ? '📖 本机参考依据（零外发）'
            : isEffectiveOfflineChannel
              ? '📖 本机参考依据（零外发）'
              : '📖 本机匹配参考（未发往模型）';

    const primaryCiteBookTitle =
      displayCitations[0]?.bookTitle?.trim() ||
      activeBook?.title ||
      '当前书籍';
    const inlineQuoteLabel = `依据《${primaryCiteBookTitle}》${
      displayCitations.length > 1 ? ` · ${displayCitations.length} 处` : ''
    }`;

    const turnKey = `turn-ground-${turnIdx}`;
    const isExpanded = Boolean(expandedTurnGroundingKeys[turnKey]);

    return (
      <View style={styles.turnGroundingWrap}>
        <Pressable
          onPress={() => toggleTurnGroundingExpanded(turnKey)}
          accessibilityRole="button"
          accessibilityState={{ expanded: isExpanded }}
          accessibilityLabel={`${capsuleLabel}，${isExpanded ? '点击收起原文摘录' : '点击展开原文摘录'}`}
          style={({ pressed }) => [
            styles.dlgQuoteToggleBtn,
            pressed && styles.btnPressed,
          ]}
        >
          <BookIcon size={12} color={activePalette.pine} strokeWidth={2} />
          <Text style={styles.dlgQuoteToggleLabel} numberOfLines={1}>
            {inlineQuoteLabel}
          </Text>
          <AnimatedChevron
            expanded={isExpanded}
            color={PINE_GREEN}
            reduceMotion={reduceMotion}
          />
        </Pressable>

        {isExpanded ? (
          <View style={styles.dlgQuoteExpandedBox}>
            {boundPassageText ? (
              <Text
                {...DAWN_SERIF_WEB_ATTR}
                style={styles.dlgQuoteSerifText}
                numberOfLines={3}
              >
                “{boundPassageText}”
              </Text>
            ) : null}

            {displayCitations.map(
              (cite: TurnGroundingCitation, cIdx: number) => {
                const label = cite.chapterTitle?.trim()
                  ? `《${cite.bookTitle}》· ${cite.chapterTitle}`
                  : `《${cite.bookTitle}》`;
                return (
                  <View
                    key={`ground-${turnIdx}-${cite.cardId}-${cIdx}`}
                    style={styles.dlgCiteItem}
                  >
                    {cite.excerpt?.trim() ? (
                      <Text
                        {...DAWN_SERIF_WEB_ATTR}
                        style={styles.dlgQuoteSerifText}
                        numberOfLines={3}
                      >
                        “{cite.excerpt.trim()}”
                      </Text>
                    ) : (
                      <Text
                        {...DAWN_SERIF_WEB_ATTR}
                        style={styles.dlgQuoteSerifText}
                        numberOfLines={2}
                      >
                        {label}
                      </Text>
                    )}
                    <View style={styles.dlgCiteFooterRow}>
                      <Text style={styles.dlgCiteChapterMeta} numberOfLines={1}>
                        {label}
                      </Text>
                      <View style={styles.groundCiteActions}>
                        {cite.bookId ? (
                          <Pressable
                            onPress={() =>
                              handleOpenBookPage(cite.bookId!, cite.cardId)
                            }
                            accessibilityRole="button"
                            accessibilityLabel={`打开原书：${label}`}
                            style={({ pressed }) => [
                              styles.groundExcerptBtn,
                              pressed && styles.btnPressed,
                            ]}
                          >
                            <Text style={styles.groundExcerptBtnText}>
                              原书 ›
                            </Text>
                          </Pressable>
                        ) : null}
                        <Pressable
                          onPress={() =>
                            handleOpenSourceQuote(cite.cardId, {
                              excerptCandidates: [cite.excerpt, msg.text],
                              fallbackTitle: cite.cardTitle,
                            })
                          }
                          accessibilityRole="button"
                          accessibilityLabel={`快速预览摘录：${cite.cardTitle}`}
                          style={({ pressed }) => [
                            styles.groundExcerptBtn,
                            pressed && styles.btnPressed,
                          ]}
                        >
                          <Text style={styles.groundExcerptBtnText}>摘录</Text>
                        </Pressable>
                      </View>
                    </View>
                  </View>
                );
              }
            )}
          </View>
        ) : null}
      </View>
    );
  };

  const handleToggleAutoSpeak = useCallback(() => {
    void toggleVoiceAutoSpeak().catch((err) => {
      console.warn('[SpeakScreen] toggleVoiceAutoSpeak failed', err);
      showToast('切换自动播报失败，请重试', 'warning');
    });
  }, [toggleVoiceAutoSpeak, showToast]);

  // Screen readers and wide screens keep the source in a single, stable header.
  const transcriptContext = (
    <View style={styles.dlgMetaRow}>
      <Text style={[styles.dlgMetaText, isWide && styles.wideChatTitle]} numberOfLines={1}>
        {resolvedScenario.tag} · {resolvedScenario.role}
      </Text>
      <Pressable
        onPress={() => setGroundingSheetOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`当前依据范围：${getScopeShortLabel(voiceBookScope)}`}
        style={({ pressed }) => [
          styles.dlgScopeBadge,
          pressed && styles.btnPressed,
        ]}
      >
        <Text style={styles.dlgScopeBadgeText}>
          {getScopeShortLabel(voiceBookScope).replace(/^仅用/, '仅')} ▾
        </Text>
      </Pressable>
    </View>
  );
  const transcriptListBlock = (
    <View style={styles.transcriptWrap}>
      {!isWide && transcriptContext}
      {voiceTranscript.length > 0 ? (
        <View style={styles.utteranceList}>
          {voiceTranscript.map((msg, idx) => {
            const isUser = msg.role === 'user';
            // Replaying a speaker clip during a duplex call would feed it into
            // the microphone and steal audio focus. Replay after hang-up.
            const replayAvailable = !(isGeminiLiveSession && isLiveSessionActive);
            const hasRealAudio = Boolean(
              msg.audioUri?.trim() &&
                (msg.audioDurationSec === undefined || msg.audioDurationSec > 0)
            );
            const audioKey = `${
              isUser ? 'user-clip' : hasRealAudio ? 'coach-clip' : 'coach-tts'
            }-${idx}`;
            const isFullSessionActiveRow = Boolean(
              isPlayingFullSession && fullSessionPlayingIndex === idx
            );
            const isPlayingThis =
              playingAudioKey === audioKey || isFullSessionActiveRow;
            const clipDuration =
              typeof msg.audioDurationSec === 'number' &&
              msg.audioDurationSec > 0
                ? msg.audioDurationSec
                : 1;
            const parsedCoach = !isUser
              ? splitCoachUtteranceDisplay(msg.text, msg.coachingTip)
              : { body: msg.text, tip: '' };
            const displayBodyText = parsedCoach.body;
            const coachingTip = parsedCoach.tip;
            const isTurnFavorited =
              !isUser &&
              favoriteReplies.some(
                (fav) =>
                  fav.source === 'voice' && fav.text === msg.text.trim()
              );

            return (
              <View
                key={`utt-${idx}`}
                style={[
                  styles.utteranceBubble,
                  isUser ? styles.utteranceBubbleUser : styles.utteranceBubbleCoach,
                  !isUser && silkGlassWeb,
                  isFullSessionActiveRow && styles.utteranceBubblePlaying,
                ]}
              >
                {!isUser ? (
                  <View style={styles.utteranceHeadRow}>
                    <Text style={styles.utteranceSpeaker} numberOfLines={1}>
                      {resolvedScenario.role || '晴语'}
                    </Text>

                    <View style={styles.utteranceActionsRow}>
                      {replayAvailable && !hasRealAudio && msg.text.trim().length > 0 ? (
                        <Pressable
                          onPress={() => toggleSpeakCoachReply(audioKey, msg.text)}
                          hitSlop={resolveTouchHitSlop(28)}
                          accessibilityRole="button"
                          accessibilityLabel={
                            isPlayingThis ? '停止朗读' : '本机朗读'
                          }
                          style={({ pressed }) => [
                            styles.dlgPlayPill,
                            isPlayingThis && styles.dlgPlayPillActive,
                            pressed && styles.btnPressed,
                          ]}
                        >
                          <AutoSpeakIcon
                            enabled
                            size={11}
                            color={isPlayingThis ? '#FFFFFF' : '#3B4540'}
                          />
                          <Text
                            style={[
                              styles.dlgPlayPillText,
                              isPlayingThis && styles.dlgPlayPillTextActive,
                            ]}
                          >
                            {isPlayingThis ? '播报' : '朗读'}
                          </Text>
                        </Pressable>
                      ) : null}

                      {msg.text.trim().length > 0 ? (
                        <CoachFavoriteHeartButton
                          active={isTurnFavorited}
                          reduceMotion={reduceMotion}
                          onPress={() =>
                            toggleFavoriteReply({
                              source: 'voice',
                              topicLabel: currentTopicLabel,
                              text: msg.text,
                              cardId:
                                msg.turnGrounding?.citations[0]?.cardId ??
                                currentDoc?.id,
                            })
                          }
                        />
                      ) : null}
                    </View>
                  </View>
                ) : null}

                <Text
                  style={[
                    styles.utteranceBody,
                    isUser && styles.utteranceBodyUser,
                  ]}
                >
                  {displayBodyText}
                </Text>

                {replayAvailable && isUser && hasRealAudio ? (
                  <Pressable
                    onPress={() =>
                      void togglePlayVoiceClip(audioKey, msg.audioUri!)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={
                      isPlayingThis
                        ? '暂停回放我的原声'
                        : `回放我的原声 ${clipDuration} 秒`
                    }
                    style={({ pressed }) => [
                      styles.replayBar,
                      styles.replayBarSage,
                      isPlayingThis && styles.replayBarSageActive,
                      pressed && styles.btnPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.replayCircleBtn,
                        isPlayingThis && styles.replayCircleBtnActive,
                      ]}
                    >
                      <PlayPauseGlyph playing={isPlayingThis} color="#FFFFFF" />
                    </View>
                    <AudioReplayWaveBars active={isPlayingThis} tone="sage" />
                    <Text
                      style={[
                        styles.replayBarText,
                        isPlayingThis && styles.replayBarTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {isPlayingThis
                        ? `回放中 · ${clipDuration}"`
                        : `听我的原声 · ${clipDuration}"`}
                    </Text>
                  </Pressable>
                ) : null}

                {replayAvailable && !isUser && hasRealAudio ? (
                  <Pressable
                    onPress={() =>
                      void togglePlayVoiceClip(audioKey, msg.audioUri!)
                    }
                    accessibilityRole="button"
                    accessibilityLabel={
                      isPlayingThis
                        ? '暂停 AI 原声'
                        : `听 AI 原声 ${clipDuration} 秒`
                    }
                    style={({ pressed }) => [
                      styles.replayBar,
                      styles.replayBarWarm,
                      isPlayingThis && styles.replayBarWarmActive,
                      pressed && styles.btnPressed,
                    ]}
                  >
                    <View
                      style={[
                        styles.replayCircleBtn,
                        styles.replayCircleBtnWarm,
                      ]}
                    >
                      <PlayPauseGlyph playing={isPlayingThis} color="#FFFFFF" />
                    </View>
                    <AudioReplayWaveBars active={isPlayingThis} tone="warm" />
                    <Text
                      style={[
                        styles.replayBarTextWarm,
                        isPlayingThis && styles.replayBarTextActive,
                      ]}
                      numberOfLines={1}
                    >
                      {isPlayingThis
                        ? `播放中 · ${clipDuration}"`
                        : `听 AI 原声 · ${clipDuration}"`}
                    </Text>
                  </Pressable>
                ) : null}

                {coachingTip ? (
                  <View style={styles.liveCoachingTipBox}>
                    <Text style={styles.liveCoachingTipText}>
                      <Text style={styles.liveCoachingTipStrong}>点评</Text>
                      {' · '}
                      {coachingTip}
                    </Text>
                  </View>
                ) : null}

                {/* 1A 依据折叠行位于点评下方，严禁跨轮回填 */}
                {!isUser ? renderTurnGrounding(msg, idx) : null}
              </View>
            );
          })}
        </View>
      ) : !isGeminiLiveSession ? (
        <View style={styles.emptyLivePromptBox}>
          <Text style={styles.emptyLiveOpeningLabel}>本次练习</Text>
          <Text style={styles.emptyLiveHint}>发出第一句，开始聊聊这个场景。</Text>
        </View>
      ) : null}
      {isGeminiLiveSession && isLiveSessionActive && !interruptedVoiceSession && (
        <CurrentCaption initial={!voiceTranscript.length} speaker={resolvedScenario.role || '晴语'} />
      )}
    </View>
  );

  // ---- Live Recording Banner & Pending Clip & Keyboard Composer ----
  const liveRecordingBannerBlock = isHoldRecording ? (
    <View style={styles.liveRecordingBanner} accessibilityRole="alert">
      <View style={styles.liveRecordingTopRow}>
        <View style={styles.liveRecordingBadgeRow}>
          <View style={styles.liveRecordingDot} />
          <Text style={styles.liveRecordingTimerText}>
            正在收音 {formatTimer(holdRecordingSec)}
          </Text>
        </View>
        <Pressable
          onPress={handleCancelHold}
          accessibilityRole="button"
          accessibilityLabel="取消本次录音"
          style={({ pressed }) => [
            styles.liveRecordingCancelBtn,
            pressed && styles.btnPressed,
          ]}
        >
          <Text style={styles.liveRecordingCancelText}>取消</Text>
        </Pressable>
      </View>
      <Text style={styles.liveRecordingTranscriptText} numberOfLines={2}>
        {holdInterimTranscript.trim()
          ? `「${holdInterimTranscript.trim()}」`
          : isTapRecordingMode
            ? '正在听你说，说完再点下方按钮发送…'
            : '正在听你说，松开按钮即可发送…'}
      </Text>
    </View>
  ) : null;

  const pendingVoiceClipBlock =
    pendingVoiceClip && !isHoldRecording && !isReviewedState ? (
      <View style={styles.pendingClipCard}>
        <View style={styles.pendingClipTopRow}>
          <Pressable
            onPress={() =>
              void togglePlayVoiceClip('pending-clip', pendingVoiceClip.audioUri)
            }
            accessibilityRole="button"
            accessibilityLabel="回放刚录好的原声"
            style={({ pressed }) => [
              styles.pendingClipPlayBtn,
              pressed && styles.btnPressed,
            ]}
          >
            <View style={[styles.replayCircleBtn, styles.replayCircleBtnWarm]}>
              <PlayPauseGlyph
                playing={playingAudioKey === 'pending-clip'}
                color="#FFFFFF"
              />
            </View>
            <AudioReplayWaveBars
              active={playingAudioKey === 'pending-clip'}
              tone="warm"
            />
            <Text style={styles.pendingClipTitle} numberOfLines={1}>
              {playingAudioKey === 'pending-clip'
                ? `回放中 · ${pendingVoiceClip.durationSec}"`
                : `已录好 ${pendingVoiceClip.durationSec}" · 点此回放`}
            </Text>
          </Pressable>
          <Pressable
            onPress={handleDiscardPendingVoiceClip}
            accessibilityRole="button"
            accessibilityLabel="丢弃重录"
            style={({ pressed }) => [
              styles.passageClearBtn,
              pressed && styles.btnPressed,
            ]}
          >
            <Text style={styles.passageClearText}>丢弃</Text>
          </Pressable>
        </View>

        {pendingClipRecognizedText ? (
          <Text style={styles.pendingClipRecognizedPreview} numberOfLines={2}>
            已识别文字：「{pendingClipRecognizedText}」
          </Text>
        ) : null}

        {hasRetryablePendingAudioClip ? (
          <View style={styles.recoveryActions}>
            <GhostButton
              label="重试发送原声"
              tone="warm"
              onPress={() => void handleRetryPendingVoiceClip()}
            />
            {hasSendablePendingClipText ? (
              <GhostButton
                label="改发文字"
                tone="neutral"
                onPress={() =>
                  void handleSendPendingClipAsText(pendingClipTextCandidate)
                }
              />
            ) : null}
            <GhostButton label="检查 AI 连接" tone="sage" onPress={() => openVoiceSetup()} />
          </View>
        ) : (
          <Text style={styles.pendingClipHint}>
            {!isEffectiveOfflineChannel
              ? `在线分段语音未自动转写文字，可补写一句发往 ${effectiveVoiceChannel.endpointName}：`
              : !voiceSpeechCapability.canOfflineTranscribe
                ? '本机仅录音不上传 · 可先回放原声并补写一句继续：'
                : '本机离线未自动转写文字，可先回放原声或补写一句继续：'}
          </Text>
        )}

        <View style={styles.composerRow}>
          <TextInput
            value={pendingClipNoteInput}
            onChangeText={setPendingClipNoteInput}
            placeholder={
              pendingClipRecognizedText
                ? '可修改文字后改发，或直接点上方「改发文字」…'
                : '补写一句你刚才说的话…'
            }
            placeholderTextColor={activePalette.subtle}
            style={styles.composerInput}
            returnKeyType="send"
            onSubmitEditing={() => {
              if (canSendPendingClipNote) {
                void handleSendPendingClipAsText(pendingClipNoteInput);
              }
            }}
            editable={!voiceSubmitting && !storeVoiceSubmitting}
            accessibilityLabel="为已录原声补充文字"
          />
          <Pressable
            onPress={() =>
              void handleSendPendingClipAsText(pendingClipNoteInput)
            }
            disabled={!canSendPendingClipNote}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.composerSendBtn,
              !canSendPendingClipNote && styles.composerSendBtnDisabled,
              pressed && canSendPendingClipNote && styles.btnPressed,
            ]}
          >
            <Text
              style={[
                styles.composerSendText,
                !canSendPendingClipNote && styles.composerSendTextDisabled,
              ]}
            >
              发送
            </Text>
          </Pressable>
        </View>
      </View>
    ) : null;

  const voiceTextComposerBlock =
    !isReviewedState && !isHoldRecording ? (
      <View style={styles.composerWrap}>
        <View style={styles.composerMetaRow}>
          <Text style={styles.composerChannelMeta} numberOfLines={1}>
            {askBookQuestionMode
              ? '直查当前范围原文（发完复位）'
              : isGeminiLiveSession
                ? voiceMicActive && !voiceMuted && !voiceCapturePaused ? '麦克风仍在收音' : '麦克风已关'
                : '默认保持角色对话'}
          </Text>
          <Pressable
            onPress={() => setAskBookQuestionMode((prev) => !prev)}
            disabled={voiceSubmitting}
            hitSlop={4}
            accessibilityRole="switch"
            accessibilityState={{ checked: askBookQuestionMode }}
            accessibilityLabel={
              askBookQuestionMode
                ? '已开启问原文模式，点击切回正常角色对话'
                : '开启问原文模式，本条将直接查当前范围原文'
            }
            style={({ pressed }) => [
              styles.askBookTogglePill,
              askBookQuestionMode && styles.askBookTogglePillActive,
              pressed && styles.btnPressed,
            ]}
          >
            <BookIcon
              size={12}
              color={askBookQuestionMode ? activePalette.pine : activePalette.muted}
              strokeWidth={2.1}
            />
            <Text
              style={[
                styles.askBookToggleText,
                askBookQuestionMode && styles.askBookToggleTextActive,
              ]}
              numberOfLines={1}
            >
              问原文
            </Text>
          </Pressable>
        </View>
        <View
          style={[
            styles.dlgComposerPill,
            silkPillWeb,
            askBookQuestionMode && styles.dlgComposerPillAskBook,
          ]}
        >
          <TextInput
            ref={voiceInputRef}
            autoFocus={isGeminiLiveSession && showKeyboardInput}
            onFocus={() => { pinAfterKeyboard.current = isNearBottomRef.current; }}
            value={customSpokenInput}
            onChangeText={setCustomSpokenInput}
            placeholder={
              askBookQuestionMode
                ? '这一节怎样解释……？'
                : '输入想说的话，或继续开口…'
            }
            placeholderTextColor={activePalette.subtle}
            style={styles.dlgComposerInput}
            returnKeyType="send"
            onSubmitEditing={() => {
              if (canSendTextTurn) void handleSendVoiceText();
            }}
            editable={!voiceSubmitting}
            accessibilityLabel={
              askBookQuestionMode ? '输入查原文的问题' : '输入回应文字'
            }
          />
          <Pressable
            onPress={() => void handleSendVoiceText()}
            disabled={!canSendTextTurn}
            hitSlop={resolveTouchHitSlop(32)}
            accessibilityRole="button"
            accessibilityLabel={askBookQuestionMode ? '查原文' : '发送'}
            style={({ pressed }) => [
              styles.dlgSendBtn,
              askBookQuestionMode && styles.dlgSendBtnAskBook,
              !canSendTextTurn && styles.dlgSendBtnDisabled,
              pressed && canSendTextTurn && styles.btnPressed,
            ]}
          >
            {askBookQuestionMode ? (
              <Text style={styles.dlgSendBtnText}>查原文</Text>
            ) : (
              <SendPaperPlaneIcon size={12} color="#FFFFFF" />
            )}
          </Pressable>
        </View>
      </View>
    ) : null;

  // ---- Active Docked Controls Bar ----
  const activeVoiceControlsBar = (
    <View style={styles.activeControlsBar}>
      {/* 左侧：会话中可暂停/继续，或展开键盘 */}
      {isLiveSessionActive && !isHoldRecording ? (
        <Pressable
          onPress={() =>
            void (voiceCapturePaused
              ? handleResumeVoiceCapture()
              : handlePauseVoiceCapture())
          }
          disabled={voiceSubmitting || voiceStatus === 'connecting'}
          accessibilityRole="button"
          accessibilityLabel={voiceCapturePaused ? '继续收音' : '暂停收音'}
          style={({ pressed }) => [
            styles.sideControlBtn,
            voiceCapturePaused && styles.sideControlBtnActive,
            pressed && styles.btnPressed,
          ]}
        >
          {voiceCapturePaused ? (
            <MicIcon size={17} color={PINE_GREEN} />
          ) : (
            <MicOffIcon size={17} color={WARM_ORANGE} />
          )}
          <Text style={styles.sideControlLabel} numberOfLines={1}>
            {voiceCapturePaused ? '继续' : '暂停'}
          </Text>
        </Pressable>
      ) : (
        <Pressable
          onPress={() => {
            setShowKeyboardInput((prev) => {
              const next = !prev;
              if (next) {
                setTimeout(() => voiceInputRef.current?.focus(), 60);
              }
              return next;
            });
          }}
          disabled={isHoldRecording}
          accessibilityRole="button"
          accessibilityLabel={showKeyboardInput ? '收起键盘' : '键盘输入'}
          style={({ pressed }) => [
            styles.sideControlBtn,
            showKeyboardInput && styles.sideControlBtnActive,
            pressed && styles.btnPressed,
          ]}
        >
          <ChatIcon
            size={17}
            color={showKeyboardInput ? WARM_ORANGE : colors.text.secondary}
          />
          <Text style={styles.sideControlLabel} numberOfLines={1}>
            {showKeyboardInput ? '收起' : '键盘'}
          </Text>
        </Pressable>
      )}

      {/* 中间唯一主麦克风按钮 */}
      {isLiveSessionActive && voiceCapturePaused ? (
        <Pressable
          onPress={() => void handleResumeVoiceCapture()}
          disabled={voiceSubmitting}
          accessibilityRole="button"
          accessibilityLabel="继续对话"
          style={({ pressed }) => [
            styles.activeMicBtn,
            styles.activeMicBtnSage,
            pressed && styles.btnPressed,
          ]}
        >
          <MicIcon size={17} color="#FFFFFF" />
          <Text style={styles.activeMicBtnText} numberOfLines={1}>
            继续对话
          </Text>
        </Pressable>
      ) : isRealtimeVoiceMode ? (
        <Pressable
          onPress={() => void handleGeminiLivePrimaryAction()}
          disabled={primaryButtonDisabled}
          accessibilityRole="button"
          accessibilityLabel={activeControlLabel}
          style={({ pressed }) => [
            styles.activeMicBtn,
            isGeminiLiveSession &&
              voiceMicActive &&
              !voiceMuted &&
              styles.activeMicBtnSage,
            primaryButtonDisabled && styles.activeMicBtnDisabled,
            pressed && !primaryButtonDisabled && styles.btnPressed,
          ]}
        >
          {isGeminiLiveSession && voiceMicActive && !voiceMuted ? (
            <SoundWaveIcon size={17} color="#FFFFFF" />
          ) : (
            <MicIcon size={17} color="#FFFFFF" />
          )}
          <Text style={styles.activeMicBtnText} numberOfLines={1}>
            {activeControlLabel}
          </Text>
        </Pressable>
      ) : (
        <Pressable
          onPressIn={handleHoldPressIn}
          onPressOut={handleHoldPressOut}
          accessibilityRole="button"
          accessibilityLabel={activeControlLabel}
          accessibilityHint="长按说话松开发送，或轻点开始再点发送"
          style={({ pressed }) => [
            styles.activeMicBtn,
            isHoldRecording && styles.activeMicBtnRecording,
            holdButtonBusyVisual && styles.activeMicBtnDisabled,
            pressed && !holdButtonBusyVisual && styles.btnPressed,
          ]}
        >
          {isHoldRecording ? (
            <SoundWaveIcon size={17} color="#FFFFFF" />
          ) : (
            <MicIcon size={17} color="#FFFFFF" />
          )}
          <Text style={styles.activeMicBtnText} numberOfLines={1}>
            {activeControlLabel}
          </Text>
        </Pressable>
      )}

      {/* 右侧：键盘（会话中）或 结束对话 */}
      <Pressable
        onPress={() => void handleFinishVoice()}
        disabled={!isLiveSessionActive || isVoiceBusy || isHoldRecording}
        accessibilityRole="button"
        accessibilityLabel="结束对话并复盘"
        style={({ pressed }) => [
          styles.sideControlBtn,
          (!isLiveSessionActive || isHoldRecording) && styles.controlDisabled,
          pressed &&
            isLiveSessionActive &&
            !isHoldRecording &&
            styles.btnPressed,
        ]}
      >
        <PhoneOffIcon
          size={17}
          color={
            isLiveSessionActive && !isHoldRecording ? '#B04A37' : '#9E968C'
          }
        />
        <Text
          style={[
            styles.sideControlLabel,
            isLiveSessionActive && !isHoldRecording && styles.endControlLabel,
          ]}
          numberOfLines={1}
        >
          结束
        </Text>
      </Pressable>
    </View>
  );

  // ---- Post-Session Review Block ----
  const reviewedSectionBlock = isReviewedState ? (
    <View style={styles.reviewWrap}>
      {sourceBoxBlock}
      {lastVoiceReview ? (
        <>
          {(() => {
            const validHighlights = lastVoiceReview.highlights
              .map((item) => item.trim())
              .filter((item) => item.length > 0);
            const primaryRewrite = lastVoiceReview.rewrites[0] ?? null;
            const cleanOriginal = primaryRewrite?.original?.trim() ?? '';
            const cleanReason = primaryRewrite?.reason?.trim() ?? '';
            const cleanImproved = primaryRewrite?.improved?.trim() ?? '';
            const focusAudioKey = 'review-focus-user-audio';
            const isPlayingFocusAudio = playingAudioKey === focusAudioKey;
            const isRewriteFav = Boolean(
              cleanImproved &&
                favoriteReplies.some(
                  (fav) =>
                    fav.source === 'voice' && fav.text === cleanImproved
                )
            );

            return (
              <View style={[styles.focusReviewCardDawn, silkGlassWeb]}>
                <View style={styles.reviewHeadRow}>
                  <View style={styles.reviewTitleLeft}>
                    <SparkIcon size={14} color={activePalette.pine} />
                    <Text
                      {...DAWN_SERIF_WEB_ATTR}
                      style={styles.reviewDawnHeading}
                    >
                      本轮练习复盘
                    </Text>
                  </View>
                  <Badge
                    label={
                      lastVoiceReview.source === 'ai'
                        ? 'AI 深度复盘'
                        : '本机离线复盘'
                    }
                    tone={lastVoiceReview.source === 'ai' ? 'warm' : 'neutral'}
                  />
                </View>

                {validHighlights.length > 0 ? (
                  <View style={styles.reviewHighlightBox}>
                    <Text style={styles.reviewLabel}>亮点表现</Text>
                    {validHighlights.slice(0, 2).map((item, idx) => (
                      <Text
                        key={`rev-hl-${idx}`}
                        style={styles.reviewHighlightText}
                      >
                        {validHighlights.length > 1 ? `· ${item}` : item}
                      </Text>
                    ))}
                  </View>
                ) : null}

                {cleanOriginal || cleanReason ? (
                  <View style={styles.reviewIssueBox}>
                    <Text style={styles.reviewIssueLabel}>
                      待改进原句与原因
                    </Text>
                    {cleanOriginal ? (
                      <Text style={styles.reviewIssueOriginal}>
                        原句：「{cleanOriginal}」
                      </Text>
                    ) : null}
                    {cleanReason ? (
                      <Text style={styles.reviewIssueReason}>
                        {cleanReason.startsWith('原因')
                          ? cleanReason
                          : `原因：${cleanReason}`}
                      </Text>
                    ) : null}
                  </View>
                ) : null}

                {cleanImproved ? (
                  <View style={styles.reviewRewriteBox}>
                    <View style={styles.reviewRewriteHead}>
                      <Text style={styles.reviewLabelWarm}>
                        一句可更自然（练习示范，非原书引文）
                      </Text>
                      <CoachFavoriteHeartButton
                        active={isRewriteFav}
                        reduceMotion={reduceMotion}
                        onPress={() =>
                          toggleFavoriteReply({
                            source: 'voice',
                            topicLabel: currentTopicLabel,
                            text: cleanImproved,
                            cardId:
                              lastVoiceReview.recommendedKnowledgeId ??
                              undefined,
                          })
                        }
                      />
                    </View>
                    <Text style={styles.reviewImprovedText}>
                      {cleanImproved}
                    </Text>
                  </View>
                ) : null}

                {reviewCitedKnowledgeItems.length > 0 ? (
                  <View style={styles.reviewCiteBlock}>
                    <Text style={styles.reviewCiteLabel}>本轮参考出处</Text>
                    <View style={styles.reviewCiteList}>
                      {reviewCitedKnowledgeItems.map((kb) => (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={'查看复盘依据，' + formatBookCitationTag(kb)}
                          key={`rev-cite-${kb.id}`}
                          onPress={() => {
                            if (kb.bookId) {
                              handleOpenBookPage(kb.bookId, kb.id);
                            } else {
                              handleOpenSourceQuote(kb.id);
                            }
                          }}
                          style={({ pressed }) => [
                            styles.reviewCitePill,
                            pressed && styles.btnPressed,
                          ]}
                        >
                          <BookIcon size={16} color={activePalette.pine} />
                          <Text
                            style={styles.reviewCitePillText}
                            numberOfLines={2}
                          >
                            {formatBookCitationTag(kb)}
                          </Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                ) : null}

                {/* 清晰的三个收束动作：再试一次 / 查看反馈 / 完成对话 */}
                <View style={styles.reviewPrimaryActions}>
                  <Pressable
                    onPress={() =>
                      handlePracticeAgainFromReview(primaryRewrite?.improved)
                    }
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.reviewBtnPrimary,
                      pressed && styles.btnPressed,
                    ]}
                  >
                    <RefreshIcon size={15} color="#FFFFFF" />
                    <Text style={styles.reviewBtnPrimaryText}>再试一次</Text>
                  </Pressable>

                  <Pressable
                    onPress={() => setReviewDetailExpanded((prev) => !prev)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.reviewBtnSecondary,
                      pressed && styles.btnPressed,
                    ]}
                  >
                    <Text style={styles.reviewBtnSecondaryText}>
                      {reviewDetailExpanded ? '收起反馈' : '查看反馈'}
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.reviewSubActions}>
                  {firstRecordedUserAudio?.audioUri ? (
                    <Pressable
                      onPress={() =>
                        void togglePlayVoiceClip(
                          focusAudioKey,
                          firstRecordedUserAudio.audioUri!
                        )
                      }
                      accessibilityRole="button"
                      style={({ pressed }) => [
                        styles.reviewSubLink,
                        pressed && styles.btnPressed,
                      ]}
                    >
                      <SoundWaveIcon size={13} color={activePalette.pine} />
                      <Text style={styles.reviewSubLinkText}>
                        {isPlayingFocusAudio ? '暂停我的原声' : '听我的原声'}
                      </Text>
                    </Pressable>
                  ) : null}

                  <Pressable
                    onPress={handleCompleteDialogueAndAdvance}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.reviewCompleteLink,
                      pressed && styles.btnPressed,
                    ]}
                  >
                    <CheckIcon size={13} color={activePalette.pine} />
                    <Text style={styles.reviewCompleteText}>
                      完成对话 · 下一个场景
                    </Text>
                  </Pressable>
                </View>
                {lastVoiceReview.source === 'ai' && <ContentReport area="review"/>}
              </View>
            );
          })()}

          {reviewDetailExpanded ? (
            <>
              <ReviewCard
                review={lastVoiceReview}
                showReport={false}
                badgeLabel="完整 4 维反馈"
                prosody={hasMeasuredProsody ? voiceProsody : null}
                recommendedKnowledge={recommendedKnowledgeForReview}
                transcript={voiceTranscript}
                playingAudioKey={playingAudioKey}
                isPlayingFullSession={isPlayingFullSession}
                fullSessionPlayingIndex={fullSessionPlayingIndex}
                onTogglePlayClip={(key, uri) =>
                  void togglePlayVoiceClip(key, uri)
                }
                onToggleSpeakText={(key, text) =>
                  toggleSpeakCoachReply(key, text)
                }
                onTogglePlayFullSession={() =>
                  void togglePlayFullSessionReplay(voiceTranscript)
                }
                onOpenKnowledge={(id) => handleOpenSourceQuote(id)}
                onStartQuiz={(id) => {
                  selectKnowledge(id);
                  router.push({
                    pathname: '/quiz',
                    params: { kbId: id },
                  } as Href);
                }}
              />
              {canUpgradeToOnlineReview ? (
                <PaperCard variant="subtle" style={styles.onlineUpgradeCard}>
                  <View style={styles.onlineUpgradeRow}>
                    <ShieldIcon size={15} color={PINE_GREEN} />
                    <Text style={styles.onlineUpgradeText}>
                      以下为本机统计。查看脱敏预览后，可用已配置的文字模型获取反馈。
                    </Text>
                  </View>
                  <SecondaryButton
                    label="用在线模型深度复盘"
                    loading={onlineReviewLoading}
                    onPress={() => void handleOpenOnlineReviewConfirm()}
                  />
                </PaperCard>
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        <CallSummary
          key={lastFinishedSession?.id}
          duration={formatTimer(lastFinishedSession?.durationSec ?? voiceDurationSec)}
          utterances={realUtterances}
          notice={lastFinishNotice}
          connected={canUpgradeToOnlineReview}
          busy={onlineReviewLoading}
          playingKey={playingAudioKey}
          onPlay={(key, uri) => void togglePlayVoiceClip(key, uri)}
          onFeedback={() => {
            if (!isTextOnlineReady) setSetupChannel('text');
            else void handleOpenOnlineReviewConfirm();
          }}
          onRetry={() => void handlePracticeAgainFromReview()}
          onDone={handleCompleteDialogueAndAdvance}
        />
      )}
    </View>
  ) : null;

  // ---- Active Dialogue 1A Floating Silk-Glass Pill Bar ----
  const activeCompactTopBar = (
    <View style={styles.activeTopWrap}>
      <View style={[styles.dlgTopFloatBar, silkGlassWeb]}>
        {isRealtimeVoiceMode ? (
          <Pressable
            onPress={() => void handleGeminiLivePrimaryAction()}
            disabled={primaryButtonDisabled}
            accessibilityRole="button"
            accessibilityLabel={activeControlLabel}
            style={({ pressed }) => [
              styles.dlgSpeakTrigger,
              pressed && styles.btnPressed,
            ]}
          >
            <View
              style={[
                styles.dlgMicCircle,
                isGeminiLiveSession &&
                  voiceMicActive &&
                  !voiceMuted &&
                  styles.dlgMicCircleActive,
                Platform.OS === 'web'
                  ? ({
                      backgroundImage:
                        'linear-gradient(135deg, #FFB07C, #EE7842)',
                    } as Record<string, unknown>)
                  : null,
              ]}
            >
              {isGeminiLiveSession && voiceMicActive && !voiceMuted ? (
                <SoundWaveIcon size={13} color="#FFFFFF" />
              ) : (
                <MicIcon size={13} color="#FFFFFF" strokeWidth={2.2} />
              )}
            </View>
            <Text style={styles.dlgSpeakTriggerText} numberOfLines={1}>
              {isGeminiLiveSession && voiceMicActive && !voiceMuted
                ? '聆听中'
                : '继续说'}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            onPressIn={handleHoldPressIn}
            onPressOut={handleHoldPressOut}
            accessibilityRole="button"
            accessibilityLabel={activeControlLabel}
            accessibilityHint="长按说话松开发送，或轻点开始再点发送"
            style={({ pressed }) => [
              styles.dlgSpeakTrigger,
              pressed && styles.btnPressed,
            ]}
          >
            <View
              style={[
                styles.dlgMicCircle,
                isHoldRecording && styles.dlgMicCircleActive,
                Platform.OS === 'web'
                  ? ({
                      backgroundImage:
                        'linear-gradient(135deg, #FFB07C, #EE7842)',
                    } as Record<string, unknown>)
                  : null,
              ]}
            >
              {isHoldRecording ? (
                <SoundWaveIcon size={13} color="#FFFFFF" />
              ) : (
                <MicIcon size={13} color="#FFFFFF" strokeWidth={2.2} />
              )}
            </View>
            <Text style={styles.dlgSpeakTriggerText} numberOfLines={1}>
              {isHoldRecording ? `收音 ${formatTimer(holdRecordingSec)}` : '继续说'}
            </Text>
          </Pressable>
        )}

        <Pressable
          onPress={() => {
            setBookPickerSelectedBookId(null);
            setBookPickerOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel={`当前依据：《${activeBook?.title || '当前书籍'}》，点击换书`}
          style={({ pressed }) => [
            styles.dlgBookCenterBtn,
            pressed && styles.btnPressed,
          ]}
        >
          <Text style={styles.dlgBookCenterText} numberOfLines={1}>
            《{activeBook?.title || '当前书籍'}》 · 换书
          </Text>
        </Pressable>

        <Pressable
          onPress={() => void handleFinishVoice()}
          disabled={!isLiveSessionActive || isVoiceBusy || isHoldRecording}
          accessibilityRole="button"
          accessibilityLabel="结束对话并复盘"
          style={({ pressed }) => [
            styles.dlgReviewPill,
            (!isLiveSessionActive || isHoldRecording) && styles.controlDisabled,
            pressed &&
              isLiveSessionActive &&
              !isHoldRecording &&
              styles.btnPressed,
          ]}
        >
          <Text style={styles.dlgReviewPillText}>复盘</Text>
        </Pressable>
      </View>

      {activeTopExpanded ? (
        <View style={styles.activeTopExpandedPanel}>
          <View style={styles.activeTopPanelHeader}>
            <View style={styles.activeTopPanelBookCopy}>
              <Text style={styles.activeTopPanelBookTitle} numberOfLines={1}>
                {activeBook
                  ? `《${activeBook.title}》${activeChapterTitle ? ` · ${activeChapterTitle}` : ''}`
                  : '自由情景对话'}
              </Text>
              <Text style={styles.activeTopPanelChannelText} numberOfLines={1}>
                {!isEffectiveOfflineChannel
                  ? `${effectiveVoiceChannel.transportLabel} · ${effectiveVoiceChannel.endpointName}`
                  : hasLocalOnlyTarget
                    ? '这本书默认在本机练习（零外发）'
                    : '本机离线模式 · 零外发'}
              </Text>
            </View>
            <View style={styles.activeTopPanelQuickLinks}>
              <Pressable
                onPress={() => {
                  setBookPickerOpen(true);
                }}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.activeTopMiniBtn,
                  pressed && styles.btnPressed,
                ]}
              >
                <Text style={styles.activeTopMiniBtnText}>换书</Text>
              </Pressable>
              {hasLocalOnlyTarget ? (
                <Pressable
                  onPress={handleAdjustLocalOnlyPermission}
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.activeTopMiniBtn,
                    pressed && styles.btnPressed,
                  ]}
                >
                  <Text style={styles.activeTopMiniBtnText}>调整权限 ›</Text>
                </Pressable>
              ) : activeBook?.id ? (
                <Pressable
                  onPress={() =>
                    handleOpenBookPage(activeBook.id, currentDoc?.id ?? null)
                  }
                  accessibilityRole="button"
                  style={({ pressed }) => [
                    styles.activeTopMiniBtn,
                    pressed && styles.btnPressed,
                  ]}
                >
                  <Text style={styles.activeTopMiniBtnText}>原书 ›</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {matchedBoundPassage ? (
            <View style={styles.activeTopPassageRow}>
              <Text style={styles.activeTopPassageText} numberOfLines={2}>
                选段：「{matchedBoundPassage.passage}」
              </Text>
              <Pressable
                onPress={() => void clearActivePracticePassage()}
                accessibilityRole="button"
                accessibilityLabel="清除选段"
                style={({ pressed }) => [
                  styles.passageClearBtn,
                  pressed && styles.btnPressed,
                ]}
              >
                <Text style={styles.passageClearText}>清除选段</Text>
              </Pressable>
            </View>
          ) : null}

          <View style={styles.activeTopScopeRow}>
            <View style={styles.activeTopScopePills}>
              {SCOPE_OPTIONS.map((opt) => {
                const selected = voiceBookScope === opt.scope;
                return (
                  <Pressable
                    key={`top-scope-${opt.scope}`}
                    onPress={() => handleSelectScope(opt.scope)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      styles.activeTopScopeChip,
                      selected && styles.activeTopScopeChipActive,
                      pressed && styles.btnPressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.activeTopScopeChipText,
                        selected && styles.activeTopScopeChipTextActive,
                      ]}
                    >
                      {getScopeShortLabel(opt.scope)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              onPress={() => setGroundingSheetOpen(true)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.inlineGroundingLink,
                pressed && styles.btnPressed,
              ]}
            >
              <Text style={styles.inlineGroundingLinkText}>完整依据 ›</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );

  const liveHeader = (
    <InCallHeader orbStyle={voiceOrbStyle} state={orbState} time={formatTimer(voiceDurationSec)}
      title={[activeBook?.title, activeChapterTitle].filter(Boolean).join(' · ') || currentTopicLabel}
      level={orbLevel} muted={voiceMuted || voiceCapturePaused || !voiceMicActive}
      hasError={hasVoiceError} compact={showKeyboardInput || Boolean(isWide && script)} reduced={restMotion}
      onSource={() => setGroundingSheetOpen(true)} />
  );
  const liveDock = (
    <InCallControls
      muted={voiceMuted || voiceCapturePaused || !voiceMicActive}
      keyboard={showKeyboardInput} finishing={finishing} speaking={isVoiceSpeaking}
      onRouteError={() => showToast('未能切换免提，请检查系统的通话音频设置。', 'warning')}
      onMute={() => {
        if (voiceMuted) toggleVoiceMute();
        else if (!voiceMicActive || voiceCapturePaused) void handleGeminiLivePrimaryAction();
        else toggleVoiceMute();
      }}
      onKeyboard={() => {
        if (showKeyboardInput) Keyboard.dismiss();
        setShowKeyboardInput(!showKeyboardInput);
      }}
      onInterrupt={() => { liveMeter.interrupt(); setHasQueuedAudio(false); interruptVoice(); }}
      onFinish={() => void handleFinishVoice()}
    />
  );

  const chatViewport = (
    <View style={styles.chatScrollContainer}>
      <ScrollView
        ref={chatScrollRef}
        style={styles.narrowMiddleScroll}
        contentContainerStyle={[styles.narrowMiddleScrollContent, isWide && {paddingHorizontal: 4}]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onLayout={() => {
          if (isNearBottomRef.current) chatScrollRef.current?.scrollToEnd({ animated: false });
        }}
        onScrollBeginDrag={() => { pinAfterKeyboard.current = false; }}
        onScroll={handleChatScroll}
        scrollEventThrottle={16}
        onContentSizeChange={handleChatContentSizeChange}
      >
        {boundPassageBannerBlock}
        {voiceErrorCardBlock}
        {transcriptListBlock}
      </ScrollView>
      {hasUnreadReply ? (
        <Pressable
          onPress={scrollToChatBottom}
          accessibilityRole="button"
          accessibilityLabel="滚动到底部查看新回复"
          style={({ pressed }) => [
            styles.unreadReplyFab,
            pressed && styles.btnPressed,
          ]}
        >
          <Text style={styles.unreadReplyFabText}>↓ 有新回复</Text>
        </Pressable>
      ) : null}
    </View>
  );

  // The call dock and the source never move out of reach when the transcript grows.

  const activeDialogueLayout = (
    <View style={isWide ? styles.activeColumns : styles.narrowActiveRoot}>
      {isWide ? (
        <View style={styles.activeLeftCol}>
          <ScrollView
            style={styles.narrowMiddleScroll}
            contentContainerStyle={styles.wideCallStage}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {!isGeminiLiveSession && !interruptedVoiceSession && sourceBoxBlock}
            {interruptedVoiceSession ? interruptedCardBlock : isGeminiLiveSession ? liveHeader : <View style={styles.activeOrbCard}>
              <VoiceOrb
                orbStyle={voiceOrbStyle}
                state={orbState}
                diameter={132}
                statusLabel=""
                paused={voiceCapturePaused}
                reduceMotion={restMotion}
              />
              <Text style={styles.activeOrbStatus}>
                {voiceCapturePaused
                  ? '已暂停收音'
                  : isHoldRecording
                    ? `正在收音 ${formatTimer(holdRecordingSec)}`
                    : voiceStatus === 'connecting'
                      ? '正在连接语音…'
                      : isVoiceThinking
                        ? '晴语正在翻书思考…'
                        : isVoiceSpeaking
                          ? '晴语回应中…'
                          : isLiveSessionActive
                            ? isGeminiLiveSession
                              ? `正在聆听 · ${formatTimer(voiceDurationSec)}`
                              : `等待开口 · ${formatTimer(voiceDurationSec)}`
                            : '准备开口'}
              </Text>
              {privacyStatusBannerBlock}
            </View>}
            {isGeminiLiveSession && liveScript}
            {liveRecordingBannerBlock}
            {pendingVoiceClipBlock}
          </ScrollView>
          {!interruptedVoiceSession && (!isGeminiLiveSession || showKeyboardInput) && voiceTextComposerBlock}
          {!interruptedVoiceSession && (isGeminiLiveSession ? liveDock : activeVoiceControlsBar)}
        </View>
      ) : !interruptedVoiceSession ? (
        <View style={styles.narrowActiveTop}>
          {isGeminiLiveSession ? <>{liveHeader}{liveScript}</> : activeCompactTopBar}
        </View>
      ) : null}
      <View style={isWide ? styles.activeRightCol : styles.viewMorphFlex}>
        {isWide && <>
          {!isGeminiLiveSession && !interruptedVoiceSession && activeCompactTopBar}
          {transcriptContext}
          <View style={styles.chatDivider} />
        </>}
        {chatViewport}
      </View>
    </View>
  );

  const activeNarrowFooter = (
    <View
      style={[
        styles.narrowDockedFooter,
        { paddingHorizontal: horizontalPadding },
      ]}
    >
      <View style={styles.narrowDockedFooterInner}>
        {liveRecordingBannerBlock}
        {pendingVoiceClipBlock}
        {!interruptedVoiceSession && (!isGeminiLiveSession || showKeyboardInput) && voiceTextComposerBlock}
        {interruptedCardBlock}
        {isGeminiLiveSession && liveDock}
      </View>
    </View>
  );

  // ---- Quiet Text Mode Content ----
  const quietTextContent = (
    <View style={styles.quietStack}>
      <View style={styles.quietHeaderCard}>
        <View style={styles.quietHeaderCopy}>
          <Text style={styles.quietHeaderTitle}>打字练习</Text>
          <Text style={styles.quietHeaderSub} numberOfLines={1}>
            {isTextOnlineReady && activeEndpoint ? activeEndpoint.name : '选择情景后连接 AI'}
          </Text>
        </View>
        <Pressable
          onPress={handleToggleChannel}
          accessibilityRole="button"
          accessibilityLabel="回到语音对话"
          style={({ pressed }) => [
            styles.backToVoiceBtn,
            pressed && styles.btnPressed,
          ]}
        >
          <MicIcon size={14} color={PINE_GREEN} />
          <Text style={styles.backToVoiceText}>回到语音</Text>
        </Pressable>
      </View>

      {boundPassageBannerBlock}

      <View style={styles.chipRow}>
        <Pressable
          onPress={() => setQuietTab('roleplay')}
          style={[styles.chip, quietTab === 'roleplay' && styles.chipActive]}
        >
          <Text
            style={[
              styles.chipText,
              quietTab === 'roleplay' && styles.chipTextActive,
            ]}
          >
            文字情景对练
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setQuietTab('advisor')}
          style={[styles.chip, quietTab === 'advisor' && styles.chipActive]}
        >
          <Text
            style={[
              styles.chipText,
              quietTab === 'advisor' && styles.chipTextActive,
            ]}
          >
            帮我想一句
          </Text>
        </Pressable>
      </View>

      {quietTab === 'roleplay' ? (
        <>
        {currentDoc && (
          <Pressable
            accessibilityRole="button" accessibilityLabel="围绕本节打字聊"
            onPress={() => void handleStartRoleplay('read-together')} disabled={roleplayLoading}
            style={({pressed}) => [styles.readTalk, pressed && styles.btnPressed]}>
            <View style={{flex: 1, gap: 5}}>
              <Text style={styles.readTitle}>围绕本节打字聊</Text>
              <Text style={styles.readMeta} numberOfLines={2}>{activeBook?.title} · {activeChapterTitle || currentDoc.title}</Text>
            </View>
            <View style={styles.readBadge}><KeyboardIcon size={19} color={PINE_GREEN}/></View>
          </Pressable>
        )}
        <View style={[styles.presetGrid, isWide && styles.presetGridWide]}>
          {COACH_PRESETS.map((preset) => (
            <PaperCard key={preset.id} style={[styles.presetCard, isWide && styles.presetCardWide]}>
              <View style={styles.presetMetaRow}>
                <View style={{ flexShrink: 0 }}>
                  <Badge label={preset.tag} tone="sage" />
                </View>
                <Text
                  style={{
                    color: activePalette.muted,
                    fontSize: 12,
                    flex: 1,
                    minWidth: 0,
                    textAlign: 'right',
                  }}
                  numberOfLines={1}
                >
                  {activeBook?.title ?? '情景表达'}
                </Text>
              </View>
              <Text style={styles.presetTitle}>{preset.title}</Text>
              <Text style={styles.presetDesc}>{preset.desc}</Text>
              <View style={{flexDirection:'row', gap: 10, marginTop: 6}}>
                <Pressable
                  accessibilityLabel={`语音练习：${preset.title}`} accessibilityRole="button"
                  onPress={() => {
                    useAppStore.getState().selectDialogueScenario(voiceScenarioForPreset(preset));
                    handleToggleChannel();
                  }}
                  style={({pressed}) => [styles.callPreset, pressed && styles.btnPressed]}>
                  <MicIcon size={16} color="#FFF" />
                  <Text style={{fontSize: 14, fontWeight:'700', color:'#FFF'}}>语音练习</Text>
                </Pressable>
                <Pressable
                  disabled={roleplayLoading}
                  accessibilityLabel={`开始文字情景对练：${preset.title}`}
                  accessibilityRole="button"
                  onPress={() => void handleStartRoleplay(preset.id)}
                  style={({pressed}) => [
                    styles.callPreset,
                    {
                      backgroundColor: activePalette.pineSoft,
                      borderWidth: 1,
                      borderColor: activePalette.pineBorder,
                    },
                    pressed && styles.btnPressed,
                  ]}>
                  <KeyboardIcon size={16} color={activePalette.pine} />
                  <Text style={{fontSize: 14, fontWeight:'700', color: activePalette.pine}}>{roleplayLoading ? '连接中…' : '打字聊'}</Text>
                </Pressable>
              </View>
            </PaperCard>
          ))}
        </View>
        </>
      ) : (
        <View style={styles.advisorStack}>
          <PaperCard>
            <Text style={styles.formLabel}>
              粘贴对方的话，或描述你遇到的沟通场景
            </Text>
            <TextInput
              value={advisorQuestion}
              onChangeText={setAdvisorQuestion}
              placeholder="例如：同事临时推来新需求，怎么温和又坚定地对齐优先级…"
              placeholderTextColor={colors.text.muted}
              multiline
              textAlignVertical="top"
              style={styles.textArea}
            />

            <Text style={[styles.formLabel, styles.formLabelSpaced]}>
              你的目标意图
            </Text>
            <View style={styles.chipRow}>
              {ADVISOR_INTENTS.map((intent) => {
                const active = advisorIntent === intent;
                return (
                  <Pressable
                    key={intent}
                    onPress={() => setAdvisorIntent(intent)}
                    style={[styles.chip, active && styles.chipActive]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        active && styles.chipTextActive,
                      ]}
                    >
                      {intent}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {careProfiles.length > 0 ? (
              <>
                <Text style={[styles.formLabel, styles.formLabelSpaced]}>
                  关联人物档案（默认不附带任何隐私字段）
                </Text>
                <View style={styles.chipRow}>
                  <Pressable
                    onPress={() => selectAdvisorProfile(null)}
                    style={[
                      styles.chip,
                      !advisorProfileId && styles.chipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        !advisorProfileId && styles.chipTextActive,
                      ]}
                    >
                      不关联
                    </Text>
                  </Pressable>
                  {careProfiles.map((profile) => {
                    const active = advisorProfileId === profile.id;
                    return (
                      <Pressable
                        key={profile.id}
                        onPress={() => selectAdvisorProfile(profile.id)}
                        style={[styles.chip, active && styles.chipActive]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            active && styles.chipTextActive,
                          ]}
                        >
                          {profile.nickname} · {profile.relationship}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            ) : null}

            <View style={styles.advisorBtnWrap}>
              <PrimaryButton
                label={
                  selectedProfile
                    ? '预览摘要并生成建议'
                    : '预览并生成建议'
                }
                loading={advisorLoading}
                onPress={handleOpenAdvisorPreview}
              />
            </View>
          </PaperCard>

          {lastAdvisorResult ? (
            <View style={styles.advisorResultStack}>
              <AdvisorCard
                result={lastAdvisorResult}
                citedItems={resolvedAdvisorCitations}
                sourceLabel={
                  lastAdvisorResult.source === 'ai' && activeEndpoint
                    ? activeEndpoint.model
                    : '本地知识拆解'
                }
                copiedTier={copiedAdvisorTier}
                onPressCitation={(id) => {
                  const kb = knowledgeItems.find((k) => k.id === id);
                  handleOpenSourceQuote(id, {
                    excerptCandidates: [
                      lastAdvisorResult.psychologyNote,
                      ...lastAdvisorResult.facts,
                      kb?.mantra,
                      kb?.summary,
                    ],
                  });
                }}
                onCopyReply={(text, tier) => void handleCopyReply(text, tier)}
              />
            </View>
          ) : null}
        </View>
      )}
    </View>
  );

  // ---- Final Shell (1A · 朝霞书语 Ambient Book-Reactive Aura) ----
  const fixedCallViewport = channel === 'voice' && isActiveDialogueView && !isReviewedState;
  const isIdleVoiceHome =
    channel === 'voice' && !isActiveDialogueView && !isReviewedState;
  const bookAuraColor = activeBook?.coverColor?.trim() || PINE_GREEN;

  const allPickerBooksCount = userBooks.length + builtinBooksRanked.length;

  return (
    <View
      style={[
        styles.dawnRoot,
        { backgroundColor: activePalette.canvas },
        anySheetOpen && styles.dawnRootSheetBackdrop,
      ]}
    >
      <Animated.View
        style={[
          styles.dawnSurfaceLayer,
          { backgroundColor: activePalette.canvas },
          anySheetOpen && styles.dawnSurfaceLayerScaled,
          {
            transform: [
              { scale: sheetDepthScale },
              { translateY: sheetDepthY },
            ],
          },
        ]}
      >
        {Platform.OS === 'web' ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundImage: isObsidianTheme
                  ? 'radial-gradient(ellipse 82% 44% at 50% 42%, rgba(255,138,76,0.14) 0%, transparent 64%), radial-gradient(ellipse 88% 48% at 15% 6%, rgba(76,224,168,0.14) 0%, transparent 66%)'
                  : `radial-gradient(ellipse 88% 44% at 50% 48%, rgba(255,180,130,0.13) 0%, transparent 68%), radial-gradient(ellipse 92% 48% at 10% 4%, ${hexToRgba(bookAuraColor, 0.11)} 0%, transparent 66%)`,
              } as Record<string, unknown>,
            ]}
          />
        ) : (
          <Svg
            pointerEvents="none"
            width="100%"
            height="100%"
            viewBox="0 0 100 100"
            preserveAspectRatio="xMidYMid slice"
            style={StyleSheet.absoluteFill}
          >
            <Defs>
              <RadialGradient id="dawnAuraCenter" cx="50%" cy="48%" r="54%">
                <Stop offset="0%" stopColor="#FFB482" stopOpacity={0.14} />
                <Stop offset="65%" stopColor="#FFD7B5" stopOpacity={0.04} />
                <Stop offset="100%" stopColor="#FAF8F4" stopOpacity={0} />
              </RadialGradient>
              <RadialGradient id="dawnAuraBook" cx="10%" cy="4%" r="48%">
                <Stop offset="0%" stopColor={bookAuraColor} stopOpacity={0.11} />
                <Stop offset="70%" stopColor={bookAuraColor} stopOpacity={0.02} />
                <Stop offset="100%" stopColor="#FAF8F4" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx="50" cy="48" r="54" fill="url(#dawnAuraCenter)" />
            <Circle cx="10" cy="4" r="48" fill="url(#dawnAuraBook)" />
          </Svg>
        )}
        {Platform.OS === 'web' ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: 0.22,
                backgroundImage: isObsidianTheme
                  ? 'radial-gradient(rgba(255, 255, 255, 0.08) 0.55px, transparent 0.55px)'
                  : 'radial-gradient(rgba(25, 40, 34, 0.07) 0.55px, transparent 0.55px)',
                backgroundSize: '16px 16px',
              } as Record<string, unknown>,
            ]}
          />
        ) : null}
        <ScreenShell
          scrollable={!fixedCallViewport}
          fillContent={isIdleVoiceHome}
          safeEdges={isGeminiLiveSession ? ['top','left','right','bottom'] :
            isWide ? ['left', 'right'] : ['top', 'left', 'right']}
          style={
            fixedCallViewport
              ? styles.narrowShellRoot
              : styles.transparentShellRoot
          }
          contentContainerStyle={
            fixedCallViewport
              ? isWide ? styles.wideCallContainer : styles.narrowShellContainer
              : isIdleVoiceHome
                ? styles.idleShellContainer
                : undefined
          }
          footer={fixedCallViewport && !isWide ? activeNarrowFooter : isIdleVoiceHome && !isWide ? (
            <View style={{ paddingHorizontal: horizontalPadding, paddingBottom: 5, backgroundColor: activePalette.canvas }}>
              <CallDock {...dockProps} />
            </View>
          ) : undefined}
        >
          {/* 顶部极简栏 */}
          <View
            style={[
              styles.topBar,
              isCompact && styles.topBarCompact,
              isWide && styles.topBarWide,
            ]}
          >
            <View style={[styles.topLeft, isCompact && styles.topLeftCompact]}>
              {!isWide && <Image source={require('../../assets/brand/signature.png')}
                accessible={false} style={{ width: isCompact ? 28 : 32, height: isCompact ? 28 : 32 }} />}
              <Text
                {...DAWN_SERIF_WEB_ATTR}
                maxFontSizeMultiplier={1.15}
                numberOfLines={1}
                style={[
                  styles.brandWordmark,
                  isCompact && styles.brandWordmarkCompact,
                  { color: activePalette.ink },
                ]}
                accessibilityRole="header"
              >
                {isWide ? (channel === 'text' ? '文字练习' : '语音对话') : '晴语'}
              </Text>
              <Pressable
                onPress={() => {
                  if (channel === 'text') {
                    if (isTextOnlineReady) router.push('/settings?section=text' as Href);
                    else setSetupChannel('text');
                    return;
                  }
                  if (!isLiveSessionActive && hasLocalOnlyTarget) setSectionConsent(true);
                  else if (!isLiveSessionActive && !isRealtimeVoiceReady) openVoiceSetup();
                  else setChannelInfoSheetOpen(true);
                }}
                hitSlop={resolveTouchHitSlop(isCompact ? 32 : 36)}
                accessibilityRole="button"
                accessibilityLabel={`当前对话通道：${topModeStatusText}，点击查看完整说明`}
                style={({ pressed }) => [
                  styles.statusPill,
                  isCompact && styles.statusPillCompact,
                  {
                    backgroundColor: headerError
                      ? isObsidianTheme
                        ? 'rgba(229, 107, 85, 0.16)'
                        : '#FDF0EE'
                      : activePalette.pineSoft,
                    borderWidth: isObsidianTheme ? 1 : 0,
                    borderColor: headerError
                      ? 'rgba(229, 107, 85, 0.34)'
                      : activePalette.pineBorder,
                  },
                  pressed && styles.btnPressed,
                ]}
              >
                {headerOffline && !headerError ? (
                  <Animated.View
                    style={[
                      styles.statusDot,
                      { backgroundColor: activePalette.pine },
                      { opacity: ledPulseAnim },
                    ]}
                  />
                ) : (
                  <Animated.View
                    style={[
                      styles.statusDot,
                      headerError
                        ? styles.statusDotError
                        : { backgroundColor: activePalette.pine },
                      !headerError ? { opacity: ledPulseAnim } : null,
                    ]}
                  />
                )}
                <Text
                  maxFontSizeMultiplier={1.15}
                  ellipsizeMode="tail"
                  style={[
                    styles.statusPillText,
                    {
                      color: headerError
                        ? isObsidianTheme
                          ? '#F5A598'
                          : '#B03926'
                        : activePalette.pine,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {topModeStatusText}
                </Text>
              </Pressable>
            </View>

            <View style={[styles.topRight, isCompact && styles.topRightCompact]}>
              {isIdleVoiceHome && !dockProps.busy && <Pressable
                accessibilityRole="button" hitSlop={resolveTouchHitSlop(36)}
                accessibilityLabel={`选择对话音色，当前${toneAccessibilityLabel}`}
                onPress={() => router.push('/speech-settings' as Href)}
                style={({pressed}) => [
                  styles.topIconBtn,
                  isCompact && styles.topIconBtnCompact,
                  styles.voiceBadge,
                  {
                    backgroundColor: isObsidianTheme ? activePalette.warmSoft : tint,
                    borderWidth: isObsidianTheme ? 1 : 0,
                    borderColor: isObsidianTheme ? activePalette.warmBorder : 'transparent',
                  },
                  showToneName && styles.voiceBadgeNamed,
                  showToneName && isCompact && styles.voiceBadgeNamedCompact,
                  pressed && styles.btnPressed,
                ]}>
                <SoundWaveIcon size={isCompact ? 15 : 17} color={isObsidianTheme ? activePalette.warm : ink} />
                {showToneName && <Text maxFontSizeMultiplier={1.15} style={[styles.toneName, { color: isObsidianTheme ? activePalette.warm : ink }]} numberOfLines={1}>
                  {toneLabel}
                </Text>}
              </Pressable>}
              {channel === 'voice' ? (
                <Pressable
                  onPress={handleToggleAutoSpeak}
                  hitSlop={resolveTouchHitSlop(36)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    autoSpeakReplies
                      ? '关闭自动播报，切换为静音仅看字幕'
                      : '当前已静音仅看字幕，点击恢复自动播报'
                  }
                  style={({ pressed }) => [
                    styles.topIconBtn,
                    isCompact && styles.topIconBtnCompact,
                    silkPillWeb,
                    {
                      backgroundColor: activePalette.surfaceTranslucent,
                      borderColor: activePalette.specularRim,
                    },
                    !autoSpeakReplies &&
                      (isObsidianTheme
                        ? { backgroundColor: 'rgba(255, 255, 255, 0.06)', borderColor: activePalette.hairline }
                        : styles.topIconBtnMuted),
                    pressed && styles.btnPressed,
                  ]}
                >
                  <AutoSpeakIcon
                    enabled={autoSpeakReplies}
                    size={isCompact ? 16 : 18}
                    color={autoSpeakReplies ? activePalette.pine : activePalette.muted}
                  />
                </Pressable>
              ) : null}

              <Pressable
                onPress={() => void handleOpenHistoryDrawer()}
                hitSlop={resolveTouchHitSlop(36)}
                accessibilityRole="button"
                accessibilityLabel="打开对话记录与收藏"
                style={({ pressed }) => [
                  styles.topIconBtn,
                  isCompact && styles.topIconBtnCompact,
                  silkPillWeb,
                  {
                    backgroundColor: activePalette.surfaceTranslucent,
                    borderColor: activePalette.specularRim,
                  },
                  pressed && styles.btnPressed,
                ]}
              >
                <ClockIcon size={isCompact ? 16 : 18} color={activePalette.pine} strokeWidth={1.95} />
              </Pressable>
            </View>
          </View>

          {/* 主体：语音对话（待机 / 进行中 / 复盘）或 安静打字（视图切换柔和入场） */}
          <Animated.View
            style={[
              isIdleVoiceHome ? { flexGrow: 1, flexShrink: 0 } :
                fixedCallViewport ? styles.viewMorphFlex : undefined,
              {
                opacity: viewEnterOpacity,
                transform: [
                  { translateY: viewEnterY },
                  { scale: viewEnterScale },
                ],
              },
            ]}
          >
            {channel === 'text'
              ? quietTextContent
              : isReviewedState
                ? reviewedSectionBlock
                : isActiveDialogueView
                  ? activeDialogueLayout
                  : idleFocusStageBlock}
          </Animated.View>
        </ScreenShell>
      </Animated.View>

      {/* ================================================================= */}
      {isActiveOnlineSession && <KeepCallAwake />}
      <GeminiSetupSheet
        visible={setupChannel !== null}
        onClose={() => setSetupChannel(null)}
        onAdvanced={() => router.push((setupChannel === 'text' ? '/settings?section=text' : '/settings') as Href)}
        needsText={setupChannel === 'text'}
        onSaved={() => showToast(setupChannel === 'voice' ? '语音已就绪，轻点拨号即可开始。' :
          isReviewedState ? '文字已连接，可以继续复盘。' : '文字已连接，可以开始对话。', 'success')}
      />
      <SheetModal
        visible={sectionConsent}
        onClose={() => !grantingSection && setSectionConsent(false)}
        title="允许 AI 使用这一节？">
        <View style={{gap: 18, paddingBottom: 12}}>
          <View style={{
            borderRadius: 18,
            backgroundColor: activePalette.pineSoft,
            borderWidth: 1,
            borderColor: activePalette.pineBorder,
            gap: 7,
            padding: 16,
          }}>
            <Text style={{color: activePalette.ink, fontSize: 16, fontWeight: '700'}}>{activeBook?.title ?? '选中资料'}</Text>
            <Text style={{color: activePalette.muted, lineHeight: 22}} numberOfLines={3}>{activeChapterTitle}</Text>
          </View>
          <Text style={{color: activePalette.muted, fontSize: 15, lineHeight: 24}}>
            允许本节后仅开放当前小节给所配置的 AI；若想在「仅本书」模式下畅聊整本书，也可以一键允许整本书在线使用。随时可在阅读页改回「仅本机」。
          </Text>
          <PrimaryButton label={grantingSection ? '正在更新…' : '允许本节在线使用'}
            disabled={grantingSection} onPress={() => void grantCurrentSection()} />
          {activeBook && activeBookAllCards.length > 1 && lockedBookCardCount > 0 ? (
            <GhostButton
              label={
                grantingSection
                  ? '正在更新…'
                  : activeBook.chapters.length !== activeBookAllCards.length
                    ? `允许整本书在线使用（共 ${activeBook.chapters.length} 章 ${activeBookAllCards.length} 节）`
                    : `允许整本书在线使用（共 ${activeBookAllCards.length} 节）`
              }
              tone="sage"
              disabled={grantingSection}
              onPress={() => void grantWholeBook()}
            />
          ) : null}
          <GhostButton label="保持仅本机，换一本书" tone="sage" onPress={() => {
            setSectionConsent(false);
            setBookPickerSelectedBookId(null);
            setBookPickerOpen(true);
          }} />
        </View>
      </SheetModal>
      {/* Sheet 1: 精装书架 · 换书（1A 2 列视觉封面网格 + 章节滑入） */}
      {/* ================================================================= */}
      <SheetModal
        visible={bookPickerOpen}
        onClose={closeBookPicker}
        title={
          selectedPickerBook
            ? `《${selectedPickerBook.title}》`
            : '精装书架 · 换书'
        }
        subtitle={
          selectedPickerBook
            ? '选一章聚焦练习，或直接用整本书开聊'
            : `共 ${allPickerBooksCount} 本 · 搜书名 / 作者 / 分类`
        }
        footer={
          selectedPickerBook ? (
            <PrimaryButton
              label={`用《${selectedPickerBook.title}》开聊`}
              onPress={() =>
                void handleSelectBookAndChapter(selectedPickerBook, null)
              }
              style={styles.pickerWholeBookBtn}
            />
          ) : (
            <SecondaryButton
              label="去书城挑更多书 ›"
              onPress={() => {
                closeBookPicker();
                router.navigate('/(tabs)/store' as Href);
              }}
            />
          )
        }
      >
        <Animated.View
          style={[
            styles.sheetStack,
            {
              opacity: pickerStepFade,
              transform: [{ translateX: pickerStepX }],
            },
          ]}
        >
          {selectedPickerBook ? (
            <View style={styles.pickerSection}>
              <View style={styles.pickerStepNavRow}>
                <Pressable
                  onPress={() => setBookPickerSelectedBookId(null)}
                  accessibilityRole="button"
                  accessibilityLabel="返回书单"
                  style={({ pressed }) => [
                    styles.pickerBackBtn,
                    pressed && styles.btnPressed,
                  ]}
                >
                  <BackIcon size={14} color={activePalette.pine} />
                  <Text style={styles.pickerBackBtnText}>返回</Text>
                </Pressable>
                <Text style={styles.pickerStepCenterLabel}>选择章节</Text>
                <View style={styles.pickerStepSpacer} />
              </View>

              <View style={styles.pickerDetailHeader}>
                <DawnMiniBookCover
                  coverUri={selectedPickerBook.coverUri}
                  coverColor={selectedPickerBook.coverColor ?? PINE_GREEN}
                  guide={selectedPickerBook.source === 'builtin'}
                  title={selectedPickerBook.title}
                  localOnly={selectedPickerBook.privacyScope === 'all_local'}
                />
                <View style={styles.pickerBookCopy}>
                  <Text style={styles.pickerDetailTitle} numberOfLines={2}>
                    《{selectedPickerBook.title}》
                  </Text>
                  <Text style={styles.pickerBookMeta} numberOfLines={1}>
                    {selectedPickerBook.author || selectedPickerBook.categoryLabel} ·{' '}
                    {selectedPickerBook.chapters.length} 章
                    {selectedPickerBook.totalCards > selectedPickerBook.chapters.length
                      ? ` · ${selectedPickerBook.totalCards} 节`
                      : ''}
                  </Text>
                  <Text style={styles.pickerDetailProgress}>
                    {selectedPickerBook.source === 'builtin' ? '内置精选' : '已入架'} · 已读{' '}
                    {selectedPickerBook.readProgressPercent}%
                  </Text>
                </View>
              </View>

              <View style={styles.pickerChapterCardsWrap}>
                {selectedPickerBook.chapters.map((ch) => {
                  const isCurrentChapter =
                    activeBook?.id === selectedPickerBook.id &&
                    (ch.chapterId === activeChapterId ||
                      ch.chapterTitle === activeChapterTitle);
                  return (
                    <Pressable
                      key={`pick-detail-ch-${ch.chapterId}`}
                      onPress={() =>
                        void handleSelectBookAndChapter(selectedPickerBook, ch)
                      }
                      accessibilityRole="button"
                      accessibilityLabel={`练习章节：${ch.chapterTitle}`}
                      style={({ pressed }) => [
                        styles.pickerChapterCard,
                        isCurrentChapter && styles.pickerChapterCardActive,
                        pressed && styles.btnPressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.pickerChapterTitle,
                          isCurrentChapter && styles.pickerChapterTitleActive,
                        ]}
                        numberOfLines={1}
                      >
                        {ch.chapterTitle}
                      </Text>
                      <View
                        style={[
                          styles.pickerChapterBadgeCircle,
                          isCurrentChapter && styles.pickerChapterBadgeCircleActive,
                        ]}
                      >
                        {isCurrentChapter ? (
                          <CheckIcon size={11} color="#FFFFFF" />
                        ) : (
                          <Text style={styles.pickerChapterChev}>›</Text>
                        )}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : (
            <>
              {/* 搜索栏 */}
              <View style={styles.pickerSearchWrap}>
                <SearchIcon size={14} color={activePalette.muted} />
                <TextInput
                  value={bookPickerQuery}
                  onChangeText={setBookPickerQuery}
                  placeholder="搜书名 / 作者 / 分类…"
                  placeholderTextColor={activePalette.subtle}
                  style={styles.pickerSearchInput}
                  accessibilityLabel="搜索书籍"
                  returnKeyType="search"
                />
                {bookPickerQuery.trim().length > 0 ? (
                  <Pressable
                    onPress={() => setBookPickerQuery('')}
                    hitSlop={resolveTouchHitSlop(24)}
                    accessibilityRole="button"
                    accessibilityLabel="清除搜索"
                  >
                    <Text style={styles.pickerSearchClear}>清除</Text>
                  </Pressable>
                ) : null}
              </View>

              {/* 分类筛选 */}
              {bookPickerCategories.length > 2 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.pickerCatRow}
                >
                  {bookPickerCategories.map((cat) => {
                    const active = bookPickerCategory === cat;
                    return (
                      <Pressable
                        key={`pcat-${cat}`}
                        onPress={() => setBookPickerCategory(cat)}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        style={({ pressed }) => [
                          styles.pickerCatChip,
                          active && styles.pickerCatChipActive,
                          pressed && styles.btnPressed,
                        ]}
                      >
                        <Text
                          style={[
                            styles.pickerCatChipText,
                            active && styles.pickerCatChipTextActive,
                          ]}
                        >
                          {cat}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              ) : null}

              {allPickerBooksCount === 0 ? (
                <View style={styles.pickerEmptyWrap}>
                  <Text style={styles.pickerEmptyText}>
                    书架里还没有书。导入本地电子书或到书城添加书源后，就能围绕书本展开练习。
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Pressable
                      onPress={() => {
                        closeBookPicker();
                        router.push('/(tabs)/knowledge?openImport=1' as Href);
                      }}
                      style={styles.pickerSelectBtn}
                    >
                      <Text style={styles.pickerSelectBtnText}>导入图书</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        closeBookPicker();
                        router.navigate('/(tabs)/store' as Href);
                      }}
                      style={styles.pickerSelectBtn}
                    >
                      <Text style={styles.pickerSelectBtnText}>去书城</Text>
                    </Pressable>
                  </View>
                </View>
              ) : filteredUserBooks.length === 0 &&
              filteredBuiltinBooks.length === 0 ? (
                <View style={styles.pickerEmptyWrap}>
                  <Text style={styles.pickerEmptyText}>
                    没有找到匹配「{bookPickerQuery.trim() || bookPickerCategory}」的书籍
                  </Text>
                  <Pressable
                    onPress={() => {
                      setBookPickerQuery('');
                      setBookPickerCategory('全部');
                    }}
                    style={styles.pickerSelectBtn}
                  >
                    <Text style={styles.pickerSelectBtnText}>清除筛选</Text>
                  </Pressable>
                </View>
              ) : null}

              {filteredUserBooks.length > 0 ? (
                <View style={styles.pickerSection}>
                  <Text style={styles.pickerSectionTitle}>
                    我的书架（{filteredUserBooks.length}）
                  </Text>
                  <View style={styles.pickerBookGrid}>
                    {filteredUserBooks.map((book) => {
                      const isSelected = activeBook?.id === book.id;
                      const accent = book.coverColor?.trim() || PINE_GREEN;
                      return (
                        <Pressable
                          key={`pick-u-${book.id}`}
                          onPress={() => setBookPickerSelectedBookId(book.id)}
                          accessibilityRole="button"
                          accessibilityLabel={`查看《${book.title}》章节`}
                          style={({ pressed }) => [
                            styles.pickerGridCard,
                            isSelected && {
                              borderColor: accent,
                              borderWidth: 1.5,
                            },
                            pressed && styles.btnPressed,
                          ]}
                        >
                          <View style={styles.pickerGridTopRow}>
                            <DawnMiniBookCover
                              compact
                              coverUri={book.coverUri}
                              coverColor={accent}
                              guide={book.source === 'builtin'}
                              title={book.title}
                              localOnly={book.privacyScope === 'all_local'}
                            />
                            <View style={styles.pickerGridCopy}>
                              <View style={styles.pickerGridTagShelf}>
                                <Text style={styles.pickerGridTagShelfText}>
                                  已入架
                                </Text>
                              </View>
                              <Text
                                style={styles.pickerGridTitle}
                                numberOfLines={2}
                              >
                                {book.title}
                              </Text>
                            </View>
                          </View>
                          <View style={styles.pickerGridBarTrack}>
                            <View
                              style={[
                                styles.pickerGridBarFill,
                                {
                                  width: `${Math.max(6, Math.min(100, book.readProgressPercent))}%`,
                                  backgroundColor: accent,
                                },
                              ]}
                            />
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {filteredBuiltinBooks.length > 0 ? (
                <View style={styles.pickerSection}>
                  <Text style={styles.pickerSectionTitle}>
                    {userInterests.length > 0
                      ? '按兴趣推荐 · 内置精选'
                      : '内置精选'}
                  </Text>
                  <View style={styles.pickerBookGrid}>
                    {filteredBuiltinBooks.map((book) => {
                      const isSelected = activeBook?.id === book.id;
                      const accent = book.coverColor?.trim() || PINE_GREEN;
                      return (
                        <Pressable
                          key={`pick-b-${book.id}`}
                          onPress={() => setBookPickerSelectedBookId(book.id)}
                          accessibilityRole="button"
                          accessibilityLabel={`查看《${book.title}》章节`}
                          style={({ pressed }) => [
                            styles.pickerGridCard,
                            isSelected && {
                              borderColor: accent,
                              borderWidth: 1.5,
                            },
                            pressed && styles.btnPressed,
                          ]}
                        >
                          <View style={styles.pickerGridTopRow}>
                            <DawnMiniBookCover
                              compact
                              coverUri={book.coverUri}
                              coverColor={accent}
                              guide={book.source === 'builtin'}
                              title={book.title}
                            />
                            <View style={styles.pickerGridCopy}>
                              <View style={styles.pickerGridTagBuiltin}>
                                <Text style={styles.pickerGridTagBuiltinText}>
                                  内置
                                </Text>
                              </View>
                              <Text
                                style={styles.pickerGridTitle}
                                numberOfLines={2}
                              >
                                {book.title}
                              </Text>
                            </View>
                          </View>
                          <View style={styles.pickerGridBarTrack}>
                            <View
                              style={[
                                styles.pickerGridBarFill,
                                {
                                  width: `${Math.max(8, Math.min(100, book.readProgressPercent))}%`,
                                  backgroundColor: accent,
                                },
                              ]}
                            />
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </>
          )}
        </Animated.View>
      </SheetModal>

      {/* ================================================================= */}
      {/* Sheet 2: 依据范围与原文（1A 选项置顶 + 当前挂载书封与原文） */}
      {/* ================================================================= */}
      <SheetModal
        visible={groundingSheetOpen}
        onClose={() => setGroundingSheetOpen(false)}
        title="依据范围与原文"
        subtitle="这里决定通话时能查哪些材料。场景台词仅用于练习。"
        footer={
          activeBook?.id ? (
            <SecondaryButton
              label="打开原书阅读 ›"
              onPress={() => {
                setGroundingSheetOpen(false);
                handleOpenBookPage(activeBook.id, currentDoc?.id ?? null);
              }}
            />
          ) : undefined
        }
      >
        <View style={styles.sheetStack}>
          {/* 方案 A：紧凑三段式滑动胶囊 + 一行当前范围说明 */}
          <ScopeSegmentedBar
            value={voiceBookScope}
            onChange={handleSelectScope}
            showDescription
          />

          {/* 1A 淡绿当前挂载卡 */}
          <View style={styles.groundMountCard}>
            <View style={styles.groundMountHeaderRow}>
              <DawnMiniBookCover
                compact
                coverUri={activeBook?.coverUri}
                coverColor={activeBook?.coverColor ?? PINE_GREEN}
                guide={activeBook?.source === 'builtin'}
            title={activeBook?.title ?? '晴语精选'}
                localOnly={hasLocalOnlyTarget}
              />
              <View style={styles.groundSheetBookCopy}>
                <Text style={styles.groundMountTitle} numberOfLines={1}>
                  {activeBook ? `练习依据 · 《${activeBook.title}》` : '练习依据 · 自由练习'}
                </Text>
                <Text style={styles.groundSheetChapter} numberOfLines={1}>
                  {activeBook
                    ? activeChapterTitle || '第 1 章'
                    : '未绑定书籍 · 可随时点「换书」加入依据'}
                </Text>
                <View style={styles.groundSheetMetaTags}>
                  {!activeBook ? (
                    <Badge label="自由练习" tone="neutral" />
                  ) : activeBook.source === 'builtin' ? (
                    <Badge label="内置精选" tone="neutral" />
                  ) : (
                    <Badge label="已入架" tone="sage" />
                  )}
                  {hasLocalOnlyTarget ? (
                    <Badge label="仅本机" tone="sage" />
                  ) : null}
                </View>
              </View>
            </View>
            {matchedBoundPassage ? (
              <View style={styles.groundBoundInnerRow}>
                <Text
                  {...DAWN_SERIF_WEB_ATTR}
                  style={styles.groundMountSerifQuote}
                  numberOfLines={3}
                >
                  “{matchedBoundPassage.passage}”
                </Text>
                <Pressable
                  onPress={() => void clearActivePracticePassage()}
                  accessibilityRole="button"
                  accessibilityLabel="清除选段"
                  style={({ pressed }) => [
                    styles.passageClearBtn,
                    pressed && styles.btnPressed,
                  ]}
                >
                  <Text style={styles.passageClearText}>清除选段</Text>
                </Pressable>
              </View>
            ) : sourceExcerpt ? (
              <Text
                {...DAWN_SERIF_WEB_ATTR}
                style={styles.groundMountSerifQuote}
                numberOfLines={3}
              >
                {sourceExcerpt}
              </Text>
            ) : null}
          </View>

          {/* 情景练习示范（明确与原书引文区分） */}
          <View style={styles.groundSampleBox}>
            <Text style={styles.groundSampleLabel}>
              {exercise === 'scene' ? '情景示例' : '试着这样开头'} · {' '}
              {getDifficultyLabel(resolvedScenario.difficulty)}
            </Text>
            <Text style={styles.groundSampleText}>
              {resolvedScenario.sampleExpression}
            </Text>
          </View>
        </View>
      </SheetModal>

      {/* ================================================================= */}
      {/* Sheet 2.5: 顶部通道状态轻量说明弹窗 */}
      {/* ================================================================= */}
      <SheetModal
        visible={channelInfoSheetOpen}
        onClose={() => setChannelInfoSheetOpen(false)}
        title="当前对话通道"
        subtitle={topChannelDetailInfo.headline}
      >
        <View style={styles.sheetStack}>
          <View style={styles.channelInfoCard}>
            <View style={styles.channelInfoHeaderRow}>
              <Badge
                label={topChannelDetailInfo.badge}
                tone={
                  hasVoiceError
                    ? 'warm'
                    : isEffectiveOfflineChannel
                      ? 'sage'
                      : 'warm'
                }
              />
              {isEffectiveOfflineChannel && !hasVoiceError ? (
                <LockIcon size={13} color={activePalette.pine} />
              ) : null}
            </View>
            <Text style={styles.channelInfoDesc}>
              {topChannelDetailInfo.subtitle}
            </Text>
          </View>

          <View style={styles.prefActionsRow}>
            <SecondaryButton
              label="声音与朗读 ›"
              fullWidth={false}
              style={styles.prefActionBtn}
              onPress={() => {
                setChannelInfoSheetOpen(false);
                router.push('/speech-settings' as Href);
              }}
            />
            <SecondaryButton
              label={hasLocalOnlyTarget ? '调整权限 ›' : '模型与通道设置 ›'}
              fullWidth={false}
              style={styles.prefActionBtn}
              onPress={() => {
                setChannelInfoSheetOpen(false);
                if (hasLocalOnlyTarget) {
                  handleAdjustLocalOnlyPermission();
                } else {
                  router.push('/settings' as Href);
                }
              }}
            />
          </View>
          <SecondaryButton
            label="对话风格与纠偏 ›"
            icon={<SettingsIcon size={14} color={activePalette.muted} />}
            onPress={() => {
              setChannelInfoSheetOpen(false);
              setMoreSettingsSheetOpen(true);
            }}
          />
        </View>
      </SheetModal>

      {/* ================================================================= */}
      {/* Sheet 3: 更多对话偏好（把旧首屏杂项干净收拢到这里） */}
      {/* ================================================================= */}
      <SheetModal
        visible={moreSettingsSheetOpen}
        onClose={() => setMoreSettingsSheetOpen(false)}
        title="对话偏好"
        subtitle="选择声音、实时提示与练习方式"
      >
        <View style={styles.sheetStack}>
          <View style={styles.prefRow}>
            <View style={styles.prefCopy}>
              <Text style={styles.prefTitle}>当前语音通道</Text>
              <Text style={styles.prefSub}>
                {!isEffectiveOfflineChannel
                  ? `${effectiveVoiceChannel.transportLabel} · ${effectiveVoiceChannel.endpointName}`
                  : '请先连接实时语音'}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                setMoreSettingsSheetOpen(false);
                router.push('/settings' as Href);
              }}
              style={({ pressed }) => [
                styles.pickerSelectBtn,
                pressed && styles.btnPressed,
              ]}
            >
              <Text style={styles.pickerSelectBtnText}>去设置</Text>
            </Pressable>
          </View>

          <Pressable
            onPress={() => {
              setMoreSettingsSheetOpen(false);
              router.push('/speech-settings' as Href);
            }}
            accessibilityRole="button"
            accessibilityLabel="打开独立声音与朗读页"
            style={({ pressed }) => [
              styles.prefRow,
              styles.prefLinkRow,
              pressed && styles.btnPressed,
            ]}
          >
            <View style={styles.prefCopy}>
              <Text style={styles.prefTitle}>声音与朗读 ›</Text>
              <Text style={styles.prefSub}>
                试听通话音色，调整朗读速度
              </Text>
            </View>
            <Text style={styles.prefLinkChevron}>前往</Text>
          </Pressable>

          <View style={styles.prefRow}>
            <View style={styles.prefCopy}>
              <Text style={styles.prefTitle}>边聊边指正提示</Text>
              <Text style={styles.prefSub}>
                遇到需要改进的表达时给一句建议
              </Text>
            </View>
            <Switch
              value={voiceLiveCoachingEnabled}
              onValueChange={(val) => setVoiceLiveCoachingEnabled(val)}
              trackColor={{
                false: isObsidianTheme ? 'rgba(255, 255, 255, 0.16)' : '#D8D1C6',
                true: isObsidianTheme ? '#18755A' : activePalette.pine,
              }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={styles.prefSection}>
            <Text style={styles.prefTitle}>对聊氛围主题</Text>
            <View style={styles.interestChipsWrap}>
              {VOICE_CONVERSATION_TOPICS.map((topic) => {
                const active = voiceTopicId === topic.id;
                return (
                  <Pressable
                    key={topic.id}
                    onPress={() => setVoiceTopicId(topic.id)}
                    style={[
                      styles.interestChip,
                      active && styles.interestChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.interestChipText,
                        active && styles.interestChipTextActive,
                      ]}
                    >
                      {topic.shortLabel}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.prefActionsRow}>
            <SecondaryButton
              label={channel === 'voice' ? '切换到打字练习' : '回到语音对话'}
              fullWidth={false}
              style={styles.prefActionBtn}
              onPress={() => {
                setMoreSettingsSheetOpen(false);
                handleToggleChannel();
              }}
            />
            {!isLiveSessionActive ? (
              <GhostButton label="连接语音 AI" tone="sage"
                onPress={() => { setMoreSettingsSheetOpen(false); openVoiceSetup(); }}
              />
            ) : null}
          </View>
        </View>
      </SheetModal>

      {/* ================================================================= */}
      {/* Sheet 4: 记录与收藏抽屉（打开前已停麦） */}
      {/* ================================================================= */}
      {historyDrawerOpen ? <PracticeHistorySheet key={historyEpoch}
        onClose={() => setHistoryDrawerOpen(false)} onReuse={handleReuseFavoriteReply} /> : null}

      {/* ================================================================= */}
      {/* Sheet 6: 离线复盘显式二次确认（在线深度复盘外发脱敏预览） */}
      {/* ================================================================= */}
      <SheetModal
        visible={onlineReviewModalOpen}
        onClose={() => setOnlineReviewModalOpen(false)}
        title="发送给 AI 复盘"
        subtitle={
          onlineReviewPreview?.blockedByLocalOnly
            ? '这次对话含有仅限本机的内容，无法上传。'
            : '只发送文字和参考要点。已尝试隐藏敏感信息，请再核对一次。'
        }
        footer={
          <View style={styles.sheetFooterRow}>
            <SecondaryButton
              label={
                onlineReviewPreview?.blockedByLocalOnly ? '关闭' : '取消'
              }
              fullWidth={false}
              style={styles.sheetFooterBtn}
              onPress={() => setOnlineReviewModalOpen(false)}
            />
            <PrimaryButton
              label="确认发送"
              fullWidth={false}
              disabled={
                !onlineReviewPreview?.canSendOnline ||
                Boolean(onlineReviewPreview?.blockedByLocalOnly) ||
                !onlineReviewPreview?.targetEndpoint
              }
              loading={onlineReviewLoading}
              style={styles.sheetFooterBtn}
              onPress={() => void handleConfirmOnlineReview()}
            />
          </View>
        }
      >
        {onlineReviewPreview ? (
          <View style={styles.sheetStack}>
            {!onlineReviewPreview.canSendOnline ? (
              <View style={styles.notFoundBox} accessibilityRole="alert">
                <Text style={styles.notFoundText}>
                  {onlineReviewPreview.blockReason ??
                    '暂时无法发送，请检查文字服务设置。'}
                </Text>
              </View>
            ) : null}

            <View style={styles.groundSectionBox}>
              <Text style={styles.groundSectionLabel}>接收方</Text>
              <Text style={styles.groundMethodTitle}>
                {onlineReviewPreview.targetEndpoint
                  ? `${onlineReviewPreview.targetEndpoint.name} · ${onlineReviewPreview.targetEndpoint.model}`
                  : '未检测到可用在线端点'}
              </Text>
            </View>

            <View style={styles.groundSectionBox}>
              <Text style={styles.groundSectionLabel}>
                发送的文字 · {onlineReviewPreview.totalTurnCount} 条
              </Text>
              <Text style={styles.groundMethodBody}>
                {(() => {
                  const txt =
                    onlineReviewPreview.redactedPreviewText ||
                    onlineReviewPreview.sanitizedPreview;
                  if (txt.length > 260 && !onlinePreviewExpanded) {
                    return `${txt.slice(0, 260)}…`;
                  }
                  return txt;
                })()}
              </Text>
              {(
                onlineReviewPreview.redactedPreviewText ||
                onlineReviewPreview.sanitizedPreview
              ).length > 260 ? (
                <Pressable
                  onPress={() => setOnlinePreviewExpanded((p) => !p)}
                  style={styles.textLinkBtn}
                >
                  <Text style={styles.pickerChapterAction}>
                    {onlinePreviewExpanded ? '收起预览' : '展开全部'}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {onlineReviewPreview.attachedKnowledgeItems.length > 0 && (
              <View style={styles.groundSectionBox}>
                <Text style={styles.groundSectionLabel}>
                  随附参考要点 · {onlineReviewPreview.attachedKnowledgeItems.length} 条
                </Text>
                {onlineReviewPreview.attachedKnowledgeItems.map(item => (
                  <Text style={styles.groundMethodBody} key={item.id}>
                    {item.title} · {item.mantra}
                  </Text>
                ))}
              </View>
            )}
          </View>
        ) : null}
      </SheetModal>

      {/* ================================================================= */}
      <SheetModal visible={Boolean(chatApproval)} title="用这段原文练习？"
        subtitle="发送这段文字和场景设定。之后的对话会继续使用相同参考内容。"
        onClose={() => setChatApproval(null)}
        footer={<PrimaryButton label="确认并开始打字聊" loading={roleplayLoading}
          onPress={() => chatApproval && void handleStartRoleplay(chatApproval.preset, chatApproval.delivery)} />}>
        {chatApproval && <TextReferencePanel delivery={chatApproval.delivery} book={activeBook?.title} />}
      </SheetModal>
      {/* ================================================================= */}
      <SheetModal
        visible={previewModalOpen}
        onClose={() => setPreviewModalOpen(false)}
        title="确认本次提问"
        subtitle="请检查发给文字服务的内容。个人档案只附带你勾选的字段。"
        footer={
          <View style={styles.sheetFooterRow}>
            <SecondaryButton
              label="取消"
              fullWidth={false}
              style={styles.sheetFooterBtn}
              onPress={() => setPreviewModalOpen(false)}
            />
            <PrimaryButton
              label="确认生成"
              fullWidth={false}
              disabled={previewOverLimit}
              loading={advisorLoading}
              style={styles.sheetFooterBtn}
              onPress={() => void handleConfirmAdvisorSend()}
            />
          </View>
        }
      >
        <View style={styles.sheetStack}>
          <View style={styles.groundSectionBox}>
            <Text style={styles.groundMethodBody}>
              {sanitizeTextForExternal(advisorQuestion.trim())}
            </Text>
          </View>
          {advisorApproval && <TextReferencePanel delivery={advisorApproval} book={activeBook?.title}
            onToggle={currentDoc && !hasLocalOnlyTarget && !currentDoc.localOnly
              ? () => setAdvisorApproval(textDelivery(advisorApproval.destination, advisorApproval.reference ? null : currentDoc))
              : undefined} />}
          {selectedProfile ? (
            <View style={styles.sheetStack}>
              <Text style={styles.prefSub}>
                选择要附带的脱敏字段（不包含昵称与纪念日）：
              </Text>
              {PROFILE_DRAFT_ALLOWED_FIELDS.filter((field) =>
                Boolean(selectedProfile[field]?.trim())
              ).map((field) => {
                const checked = advisorSelectedFields.includes(field);
                return (
                  <View key={field} style={styles.groundSectionBox}>
                    <Pressable
                      onPress={() => handleTogglePreviewField(field)}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      style={styles.previewCheckRow}
                    >
                      <View
                        style={[
                          styles.previewCheckbox,
                          checked && styles.previewCheckboxChecked,
                        ]}
                      >
                        {checked ? (
                          <CheckIcon
                            size={11}
                            color="#FFFFFF"
                            strokeWidth={2.5}
                          />
                        ) : null}
                      </View>
                      <Text style={styles.groundMethodTitle}>
                        {PROFILE_FIELD_LABELS[field]}
                      </Text>
                    </Pressable>
                    {checked ? (
                      <TextInput
                        value={fieldEdits[field] ?? ''}
                        onChangeText={(text) =>
                          setFieldEdits((prev) => ({ ...prev, [field]: text }))
                        }
                        multiline
                        maxLength={MAX_PROFILE_DRAFT_LENGTH}
                        style={styles.composerInput}
                      />
                    ) : null}
                  </View>
                );
              })}
              <Text
                style={[
                  styles.prefSub,
                  previewOverLimit && styles.previewDangerText,
                ]}
              >
                最终摘要（{composedPreviewSummary.length} /{' '}
                {MAX_PROFILE_DRAFT_LENGTH}）：
                {sanitizeTextForExternal(composedPreviewSummary) || '不附带档案内容'}
              </Text>
            </View>
          ) : null}
        </View>
      </SheetModal>

      {/* ================================================================= */}
      {/* Sheet 8: 原文摘录高亮抽屉 */}
      {/* ================================================================= */}
      <SourceQuoteSheet
        visible={Boolean(sourceQuoteTarget)}
        onClose={() => setSourceQuoteTarget(null)}
        cardTitle={sourceQuoteTarget?.cardTitle ?? ''}
        sectionLabel={sourceQuoteTarget?.sectionLabel ?? null}
        rawSourceText={sourceQuoteTarget?.rawSourceText ?? null}
        highlightExcerpt={sourceQuoteTarget?.highlightExcerpt ?? null}
        summaryFallback={sourceQuoteTarget?.summaryFallback ?? null}
        onPracticeCard={
          sourceQuoteTarget ? handlePracticeFromSourceQuote : undefined
        }
      />
    </View>
  );
}

const helperStyles = StyleSheet.create({
  btnPressed: {
    opacity: 0.84,
    transform: [{ scale: 0.94 }],
  },
  miniBookOuter: {
    width: 36,
    height: 48,
    position: 'relative',
    flexShrink: 0,
  },
  miniBookOuterCompact: {
    width: 34,
    height: 46,
  },
  miniBookPageEdge: {
    position: 'absolute',
    right: -2.5,
    top: 2,
    bottom: 2,
    width: 3,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: '#EFE7DA',
    borderRightWidth: 0.75,
    borderRightColor: '#D8CEBD',
  },
  miniBookFace: {
    width: 36,
    height: 48,
    borderTopLeftRadius: 3,
    borderBottomLeftRadius: 3,
    borderTopRightRadius: 6,
    borderBottomRightRadius: 6,
    borderWidth: 0,
    overflow: 'hidden',
    position: 'relative',
    ...(Platform.OS !== 'web'
      ? {
          shadowColor: '#000000',
          shadowOpacity: 0.16,
          shadowRadius: 8,
          shadowOffset: { width: -2, height: 4 },
          elevation: 3,
        }
      : null),
  },
  miniBookFaceCompact: {
    width: 34,
    height: 46,
  },
  miniBookImg: {
    width: '100%',
    height: '100%',
  },
  miniBookLinenInner: {
    flex: 1,
    paddingHorizontal: 3.5,
    paddingVertical: 5,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  miniBookGoldRule: {
    width: 10,
    height: 1,
    backgroundColor: 'rgba(242, 216, 167, 0.65)',
    marginLeft: 2,
    alignSelf: 'flex-start',
  },
  miniBookTitleStack: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 2,
  },
  miniBookTitleLine: {
    fontFamily: DAWN_SERIF,
    fontSize: 8.5,
    lineHeight: 10.5,
    fontWeight: '700',
    color: '#F5DFB8',
    letterSpacing: 0.3,
    textAlign: 'center',
  },
  miniBookFooterMark: {
    fontSize: 7,
    color: 'rgba(245, 223, 184, 0.72)',
    paddingLeft: 2,
  },
  miniBookSpineShade: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.20)',
  },
  miniBookSpineHighlight: {
    position: 'absolute',
    left: 4,
    top: 0,
    bottom: 0,
    width: 0.75,
    backgroundColor: 'rgba(255, 255, 255, 0.26)',
  },
  miniBookRibbon: {
    position: 'absolute',
    bottom: -5,
    right: 7,
    width: 5,
    height: 10,
    backgroundColor: '#D49E48',
    zIndex: 2,
  },
  playGlyphTriangle: {
    width: 0,
    height: 0,
    borderTopWidth: 4.5,
    borderBottomWidth: 4.5,
    borderLeftWidth: 7,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    marginLeft: 2,
  },
  pauseGlyphWrap: {
    flexDirection: 'row',
    gap: 2.5,
    alignItems: 'center',
  },
  pauseGlyphBar: {
    width: 2.5,
    height: 9,
    borderRadius: 1,
  },
  replayWaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
  },
  replayWaveBar: {
    width: 2.5,
    borderRadius: 2,
  },
  heartCircleBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  heartSparkRing: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: 12,
    borderWidth: 1.5,
  },
});

function createSpeakStyles(palette: AppSurfacePalette, isDark: boolean) {
  const primarySolid = isDark ? '#18755A' : palette.pine;
  const warmAccentText = isDark ? palette.warm : palette.warmDeep;
  const dangerText = isDark ? '#FF9A85' : '#B83D28';
  const dangerSoft = isDark ? 'rgba(255, 118, 92, 0.16)' : '#FDF0EE';
  const dangerBorder = isDark ? 'rgba(255, 138, 112, 0.34)' : '#EFC9C1';
  const inputBg = isDark ? 'rgba(14, 18, 26, 0.86)' : palette.surface;
  const glassShadow = Platform.OS === 'web'
    ? ({
        boxShadow: isDark
          ? '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
          : '0 4px 16px rgba(25, 74, 59, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.86)',
      } as object)
    : null;

  return StyleSheet.create({
  dawnRoot: {
    flex: 1,
    backgroundColor: palette.canvas,
    position: 'relative',
  },
  dawnRootSheetBackdrop: {
    backgroundColor: isDark ? '#050608' : (Platform.OS === 'web' ? '#161917' : '#EEE9E1'),
  },
  dawnSurfaceLayer: {
    flex: 1,
    backgroundColor: palette.canvas,
    position: 'relative',
  },
  dawnSurfaceLayerScaled: {
    borderRadius: 24,
    overflow: 'hidden',
  },
  viewMorphFlex: {
    flex: 1,
    minHeight: 0,
  },
  transparentShellRoot: {
    backgroundColor: 'transparent',
  },
  narrowShellRoot: {
    minHeight: 0,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  narrowShellContainer: {
    paddingTop: 6,
    paddingBottom: 4,
    minHeight: 0,
    overflow: 'hidden',
  },
  btnPressed: {
    opacity: 0.84,
    transform: [{ scale: 0.94 }],
  },

  // ---- Top Minimal Header ----
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  topBarCompact: {
    gap: 6,
    paddingHorizontal: 0,
  },
  topBarWide: {
    marginBottom: 20,
  },
  topLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  topLeftCompact: {
    gap: 5,
  },
  idleShellContainer: {
    flexGrow: 1,
    paddingTop: 6,
    paddingBottom: 10,
  },
  topIconBtnMuted: {
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(240, 236, 229, 0.92)',
    borderColor: palette.hairline,
  },
  brandWordmark: {
    fontFamily: DAWN_SERIF,
    fontSize: 21,
    fontWeight: '700',
    color: palette.ink,
    letterSpacing: -0.3,
    flexShrink: 0,
  },
  brandWordmarkCompact: {
    fontSize: 19,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: radius.pill,
    backgroundColor: palette.pineSoft,
    borderWidth: isDark ? 1 : 0,
    borderColor: palette.pineBorder,
    flexShrink: 1,
    minWidth: 0,
  },
  statusPillCompact: {
    gap: 4,
    minHeight: 32,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  statusPillOnline: {
    backgroundColor: palette.pineSoft,
    borderColor: palette.pineBorder,
  },
  statusPillError: {
    backgroundColor: dangerSoft,
    borderColor: dangerBorder,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  statusDotOffline: {
    backgroundColor: palette.pine,
  },
  statusDotOnline: {
    backgroundColor: isDark ? palette.pine : '#23855C',
  },
  statusDotError: {
    backgroundColor: isDark ? '#FF8773' : '#C9442E',
  },
  statusPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
    flexShrink: 1,
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  topRightCompact: {
    gap: 5,
  },
  voiceBadge: { flexDirection: 'row', gap: 5, borderColor: 'transparent' },
  voiceBadgeNamed: { width: 'auto', minWidth: 74, paddingHorizontal: 12 },
  voiceBadgeNamedCompact: { width: 'auto', minWidth: 62, paddingHorizontal: 10, gap: 4 },
  toneName: { fontSize: 12, fontWeight: '700' },
  topIconBtn: {
    minWidth: 44,
    minHeight: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.specularRim,
    alignItems: 'center',
    justifyContent: 'center',
    ...glassShadow,
  },
  topIconBtnCompact: {
    minWidth: 36,
    width: 36,
    minHeight: 36,
    height: 36,
    borderRadius: 18,
  },

  // ---- Source Box (1A 轻透书带) ----
  sourceBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 10,
    borderRadius: 22,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    ...glassShadow,
  },
  sourceBoxCompact: {
    paddingLeft: 12,
    paddingRight: 10,
    paddingVertical: 8,
    gap: 8,
  },
  sourceBoxBookPressable: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  sourceBoxBookPressableCompact: {
    gap: 8,
  },
  sourceBoxCopy: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  sourceBoxTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  sourceBoxTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: palette.ink,
    flexShrink: 1,
  },
  sourceBoxTitleCompact: {
    fontSize: 14.5,
  },
  localTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: palette.pineSoft,
    flexShrink: 0,
  },
  localTagText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.pine,
  },
  sourceBoxChapterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  sourceBoxChapter: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    color: palette.muted,
  },
  inlineGroundingLink: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexShrink: 0,
  },
  inlineGroundingLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
  },
  sourceBoxActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  switchChapterBtn: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: palette.pineSoft,
    borderWidth: 1,
    borderColor: palette.pineBorder,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  switchChapterBtnCompact: {
    minHeight: 34,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  switchChapterBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
  },
  switchBookBtn: {
    flexDirection: 'row',
    gap: 4,
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: palette.pine,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  switchBookBtnCompact: {
    minHeight: 34,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  switchBookBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  dawnSilkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    maxWidth: '100%',
    ...glassShadow,
  },
  dawnSilkCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ...glassShadow,
  },
  orbStagePrimaryPill: {
    minHeight: 40,
    paddingHorizontal: 18,
    borderRadius: radius.pill,
    backgroundColor: primarySolid,
    borderWidth: isDark ? 1 : 0,
    borderColor: palette.pineBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryGoalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: palette.warmSoft,
    borderWidth: 1,
    borderColor: palette.warmBorder,
    maxWidth: '100%',
  },
  retryGoalText: {
    flex: 1,
    fontSize: 12,
    color: warmAccentText,
  },
  retryGoalClear: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.warm,
  },

  // ---- Bound Passage Card ----
  passageCard: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    backgroundColor: isDark ? palette.warmSoft : '#FFF9F2',
    borderWidth: 1,
    borderColor: palette.warmBorder,
    gap: 6,
  },
  passageHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  passageTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  passageLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: warmAccentText,
    flexShrink: 0,
  },
  passageMeta: {
    fontSize: 12,
    color: palette.muted,
    flex: 1,
    minWidth: 0,
  },
  passageActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  passageToggleBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    minHeight: 30,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.warmSoft,
  },
  passageToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: warmAccentText,
  },
  passageClearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    minHeight: 30,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceSubtle,
  },
  passageClearText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
  },
  passageQuote: {
    fontSize: 13,
    lineHeight: 20,
    color: palette.ink,
    borderLeftWidth: 2.5,
    borderLeftColor: palette.warm,
    paddingLeft: 10,
  },

  // ---- Privacy & Channel Notices ----
  privacyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: palette.pineSoft,
    borderWidth: 1,
    borderColor: palette.pineBorder,
    width: '100%',
  },
  privacyBannerText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 18,
    color: palette.pine,
    fontWeight: '500',
  },
  privacyActionLink: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    minHeight: 30,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    flexShrink: 0,
  },
  privacyActionLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
  },
  onlineChannelBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: palette.warmSoft,
    borderWidth: 1,
    borderColor: palette.warmBorder,
    width: '100%',
  },
  onlineChannelBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: warmAccentText,
    fontWeight: '500',
  },
  interestChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  interestChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 38,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceSubtle,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  interestChipActive: {
    backgroundColor: palette.pineSoft,
    borderColor: palette.pine,
  },
  interestChipText: {
    fontSize: 13,
    fontWeight: '500',
    color: palette.muted,
  },
  interestChipTextActive: {
    color: palette.pine,
    fontWeight: '700',
  },

  // ---- Recovery / Error Cards ----
  reconnect: {
    borderRadius: 22,
    padding: 16,
    gap: 12,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    ...glassShadow,
  },
  recoverTitle: { fontSize: 16, fontWeight: '700', color: palette.ink },
  resumeBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: 24,
    paddingHorizontal: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: primarySolid,
  },
  resumeText: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  recoveryCard: {
    gap: 10,
  },
  recoveryHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  recoveryMeta: {
    fontSize: 12,
    color: palette.muted,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.ink,
    flex: 1,
  },
  recoveryBody: {
    fontSize: 13,
    lineHeight: 20,
    color: palette.muted,
  },
  recoveryActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  textLinkBtn: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    minHeight: 40,
    justifyContent: 'center',
  },

  // ---- Active Dialogue Layout ----
  wideCallContainer: {
    minHeight: 0,
    paddingTop: 18,
    paddingBottom: 24,
  },
  activeColumns: {
    flex: 1,
    minHeight: 0,
    flexDirection: 'row',
    gap: 22,
    alignItems: 'stretch',
  },
  activeLeftCol: {
    flex: 1.08,
    minWidth: 0,
    minHeight: 0,
    paddingBottom: 10,
    gap: 12,
  },
  wideCallStage: {
    flexGrow: 1,
    justifyContent: 'center',
    paddingHorizontal: 8,
    gap: 12,
  },
  activeRightCol: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    gap: 12,
    borderWidth: 1,
    backgroundColor: isDark ? 'rgba(20, 24, 33, 0.56)' : 'rgba(255, 255, 255, 0.54)',
    borderColor: palette.hairline,
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 8,
    borderRadius: 26,
    ...glassShadow,
  },
  wideChatTitle: { fontSize: 14, fontWeight: '700', color: palette.ink },
  chatDivider: { height: 1, backgroundColor: palette.hairline },
  activeOrbCard: {
    backgroundColor: palette.surfaceTranslucent,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: palette.hairline,
    padding: 18,
    alignItems: 'center',
    gap: 10,
    ...glassShadow,
  },
  activeOrbStatus: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.ink,
  },
  narrowActiveRoot: {
    flex: 1,
    minHeight: 0,
    gap: 8,
  },
  narrowActiveTop: {
    gap: 6,
  },
  activeTopWrap: {
    gap: 6,
  },
  activeTopExpandedPanel: {
    padding: 12,
    borderRadius: 16,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    gap: 8,
    ...glassShadow,
  },
  activeTopPanelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  activeTopPanelBookCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  activeTopPanelBookTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.ink,
  },
  activeTopPanelChannelText: {
    fontSize: 12,
    color: palette.pine,
  },
  activeTopPanelQuickLinks: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  activeTopMiniBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceSubtle,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  activeTopMiniBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
  },
  activeTopPassageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: palette.warmSoft,
    borderWidth: 1,
    borderColor: palette.warmBorder,
  },
  activeTopPassageText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    lineHeight: 18,
    color: palette.ink,
  },
  activeTopScopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    flexWrap: 'wrap',
  },
  activeTopScopePills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  activeTopScopeChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceSubtle,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  activeTopScopeChipActive: {
    backgroundColor: palette.pineSoft,
    borderColor: palette.pine,
  },
  activeTopScopeChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
  },
  activeTopScopeChipTextActive: {
    color: palette.pine,
    fontWeight: '700',
  },
  chatScrollContainer: {
    flex: 1,
    minHeight: 0,
    position: 'relative',
  },
  narrowMiddleScroll: {
    flex: 1,
    minHeight: 0,
  },
  narrowMiddleScrollContent: {
    gap: 10,
    paddingBottom: 18,
  },
  unreadReplyFab: {
    position: 'absolute',
    right: 12,
    bottom: 10,
    minHeight: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: primarySolid,
    borderWidth: isDark ? 1 : 0,
    borderColor: palette.pineBorder,
  },
  unreadReplyFabText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  narrowDockedFooter: {
    paddingTop: 6,
    paddingBottom: 8,
    backgroundColor: 'transparent',
    borderTopWidth: 0,
  },
  narrowDockedFooterInner: {
    gap: 8,
  },

  // ---- Transcript & Per-Turn Grounding ----
  transcriptWrap: {
    gap: 10,
  },
  utteranceList: {
    gap: 10,
  },
  utteranceBubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
    borderWidth: 1,
    gap: 8,
  },
  utteranceBubbleUser: {
    alignSelf: 'flex-end',
    maxWidth: '85%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: primarySolid,
    borderColor: isDark ? palette.pineBorder : primarySolid,
    borderBottomRightRadius: 4,
  },
  utteranceBubbleCoach: {
    alignSelf: 'flex-start',
    maxWidth: '92%',
    backgroundColor: palette.surfaceTranslucent,
    borderColor: palette.hairline,
    borderBottomLeftRadius: 4,
    ...glassShadow,
  },
  utteranceBubblePlaying: {
    borderColor: palette.warm,
  },
  captionMark: { color: palette.pine, fontSize: 12, lineHeight: 20, fontWeight: '600' },
  utteranceHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  utteranceSpeaker: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
    flexShrink: 1,
  },
  utteranceActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  utteranceBody: {
    fontSize: 16,
    lineHeight: 25,
    color: palette.ink,
  },
  utteranceBodyUser: {
    color: '#FFFFFF',
  },
  dlgPlayPill: {
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(25, 40, 34, 0.06)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dlgPlayPillActive: {
    backgroundColor: primarySolid,
  },
  dlgPlayPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
  },
  dlgPlayPillTextActive: {
    color: '#FFFFFF',
  },
  liveCoachingTipStrong: {
    fontWeight: '700',
    color: palette.pine,
  },
  dlgQuoteToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  dlgQuoteToggleLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.pine,
    flexShrink: 1,
  },
  dlgQuoteExpandedBox: {
    marginTop: 4,
    paddingLeft: 10,
    borderLeftWidth: 2,
    borderLeftColor: palette.pine,
    gap: 6,
  },
  dlgQuoteSerifText: {
    fontFamily: DAWN_SERIF,
    fontSize: 12,
    lineHeight: 19,
    color: palette.muted,
  },
  dlgCiteItem: {
    gap: 4,
  },
  dlgCiteFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  dlgCiteChapterMeta: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    color: palette.muted,
  },

  // Per-turn grounding styles (collapsible honest capsules)
  turnGroundingWrap: {
    gap: 6,
    marginTop: 2,
  },
  groundCiteActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  groundExcerptBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    minHeight: 32,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.pineBorder,
    flexShrink: 0,
  },
  groundExcerptBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
  },
  notFoundCompactBar: {
    marginTop: 2,
  },
  notFoundBox: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: palette.surfaceSubtle,
    borderWidth: 1,
    borderColor: palette.hairline,
    gap: 6,
  },
  notFoundTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: warmAccentText,
  },
  notFoundText: {
    fontSize: 12,
    lineHeight: 18,
    color: palette.muted,
  },
  notFoundActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  widenScopeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.pineBorder,
  },
  widenScopeBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
  },
  scenarioOnlyCapsule: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceSubtle,
  },
  scenarioOnlyCaption: {
    fontSize: 12,
    color: palette.muted,
    fontWeight: '500',
  },

  emptyLivePromptBox: {
    padding: 16,
    borderRadius: 18,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    gap: 8,
  },
  emptyLiveOpeningLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.warm,
  },
  emptyLiveHint: {
    fontSize: 13,
    color: palette.muted,
  },

  // ---- Audio Replay Bars ----
  replayBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 38,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  replayBarSage: {
    backgroundColor: palette.surfaceTranslucent,
    borderColor: palette.hairline,
  },
  replayBarSageActive: {
    backgroundColor: primarySolid,
    borderColor: palette.pineBorder,
  },
  replayBarWarm: {
    backgroundColor: palette.warmSoft,
    borderColor: palette.warmBorder,
  },
  replayBarWarmActive: {
    backgroundColor: palette.warm,
    borderColor: palette.warm,
  },
  replayCircleBtn: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: primarySolid,
    alignItems: 'center',
    justifyContent: 'center',
  },
  replayCircleBtnActive: {
    backgroundColor: '#145843',
  },
  replayCircleBtnWarm: {
    backgroundColor: palette.warm,
  },
  replayBarText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.pine,
    flexShrink: 1,
  },
  replayBarTextWarm: {
    fontSize: 12,
    fontWeight: '600',
    color: warmAccentText,
    flexShrink: 1,
  },
  replayBarTextActive: {
    color: '#FFFFFF',
  },
  liveCoachingTipBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: palette.pineSoft,
    borderWidth: 1,
    borderColor: palette.pineBorder,
  },
  liveCoachingTipText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: palette.ink,
  },

  // ---- Recording Banner / Pending Clip / Composer ----
  liveRecordingBanner: {
    padding: 12,
    borderRadius: 16,
    backgroundColor: palette.warmSoft,
    borderWidth: 1,
    borderColor: palette.warmBorder,
    gap: 6,
  },
  liveRecordingTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  liveRecordingBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveRecordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: palette.warm,
  },
  liveRecordingTimerText: {
    fontSize: 13,
    fontWeight: '700',
    color: warmAccentText,
    fontVariant: ['tabular-nums'],
  },
  liveRecordingCancelBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    minHeight: 32,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.warmBorder,
  },
  liveRecordingCancelText: {
    fontSize: 12,
    fontWeight: '600',
    color: warmAccentText,
  },
  liveRecordingTranscriptText: {
    fontSize: 13,
    lineHeight: 19,
    color: palette.ink,
  },
  pendingClipCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.warmSoft,
    borderWidth: 1,
    borderColor: palette.warmBorder,
    gap: 8,
  },
  pendingClipTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  pendingClipPlayBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pendingClipTitle: {
    fontSize: 13,
    fontWeight: '600',
    color: warmAccentText,
    flexShrink: 1,
  },
  pendingClipHint: {
    fontSize: 12,
    color: palette.muted,
  },
  pendingClipRecognizedPreview: {
    fontSize: 12,
    lineHeight: 18,
    color: palette.ink,
    backgroundColor: palette.surfaceTranslucent,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  composerWrap: {
    gap: 6,
  },
  composerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  composerChannelMeta: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    color: palette.muted,
  },
  askBookTogglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 34,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    flexShrink: 0,
  },
  askBookTogglePillActive: {
    backgroundColor: palette.pineSoft,
    borderColor: palette.pine,
  },
  askBookToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
    flexShrink: 0,
  },
  askBookToggleTextActive: {
    color: palette.pine,
    fontWeight: '700',
  },
  dlgTopFloatBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    paddingLeft: 8,
    paddingRight: 8,
    paddingVertical: 6,
    ...glassShadow,
  },
  dlgSpeakTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  dlgMicCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: palette.warm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dlgMicCircleActive: {
    backgroundColor: '#D95D26',
  },
  dlgSpeakTriggerText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.ink,
  },
  dlgBookCenterBtn: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  dlgBookCenterText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.pine,
  },
  dlgReviewPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: dangerSoft,
    borderWidth: isDark ? 1 : 0,
    borderColor: dangerBorder,
    flexShrink: 0,
  },
  dlgReviewPillText: {
    fontSize: 12,
    fontWeight: '700',
    color: dangerText,
  },
  dlgMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 4,
  },
  dlgMetaText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    fontWeight: '500',
    color: palette.muted,
  },
  dlgScopeBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceSubtle,
  },
  dlgScopeBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.pine,
  },
  dlgComposerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: radius.pill,
    backgroundColor: isDark ? palette.surfaceElevated : 'rgba(255, 255, 255, 0.92)',
    borderWidth: 1,
    borderColor: palette.hairlineStrong,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 6,
    ...glassShadow,
  },
  dlgComposerPillAskBook: {
    borderColor: palette.pine,
  },
  dlgComposerInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 34,
    fontSize: 14,
    color: palette.ink,
    paddingVertical: 4,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  dlgSendBtn: {
    minWidth: 44,
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: palette.warm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  dlgSendBtnAskBook: {
    backgroundColor: primarySolid,
  },
  dlgSendBtnDisabled: {
    opacity: 0.48,
  },
  dlgSendBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  composerInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: inputBg,
    borderWidth: 1,
    borderColor: palette.hairlineStrong,
    fontSize: 14,
    color: palette.ink,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  composerSendBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: radius.pill,
    backgroundColor: primarySolid,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  composerSendBtnDisabled: {
    backgroundColor: palette.surfaceSubtle,
  },
  composerSendText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  composerSendTextDisabled: {
    color: palette.subtle,
  },
  channelInfoCard: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
    backgroundColor: palette.surfaceSubtle,
    borderWidth: 1,
    borderColor: palette.hairline,
    gap: 8,
  },
  channelInfoHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  channelInfoDesc: {
    fontSize: 13,
    lineHeight: 20,
    color: palette.muted,
  },
  prefLinkRow: {
    backgroundColor: palette.surfaceSubtle,
  },
  prefLinkChevron: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
    flexShrink: 0,
  },

  // ---- Active Controls Bar ----
  activeControlsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sideControlBtn: {
    width: 64,
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    flexShrink: 0,
    ...glassShadow,
  },
  sideControlBtnActive: {
    backgroundColor: palette.warmSoft,
    borderColor: palette.warmBorder,
  },
  controlDisabled: {
    opacity: 0.45,
  },
  sideControlLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
  },
  endControlLabel: {
    color: dangerText,
  },
  activeMicBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    borderRadius: radius.pill,
    backgroundColor: palette.warm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  activeMicBtnSage: {
    backgroundColor: primarySolid,
  },
  activeMicBtnRecording: {
    backgroundColor: '#C24609',
  },
  activeMicBtnDisabled: {
    backgroundColor: palette.surfaceSubtle,
  },
  activeMicBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#FFFFFF',
  },

  // ---- Review Card ----
  reviewWrap: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    gap: 14,
  },
  reviewHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reviewHighlightBox: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.pineSoft,
    borderWidth: 1,
    borderColor: palette.pineBorder,
    gap: 4,
  },
  reviewLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
  },
  reviewHighlightText: {
    fontSize: 13,
    lineHeight: 20,
    color: palette.ink,
  },
  reviewIssueBox: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.warmSoft,
    borderWidth: 1,
    borderColor: palette.warmBorder,
    gap: 6,
  },
  reviewIssueLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: warmAccentText,
  },
  reviewIssueOriginal: {
    fontSize: 13,
    lineHeight: 20,
    fontWeight: '600',
    color: palette.ink,
  },
  reviewIssueReason: {
    fontSize: 13,
    lineHeight: 20,
    color: palette.muted,
  },
  reviewRewriteBox: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.warmSoft,
    borderWidth: 1,
    borderColor: palette.warmBorder,
    gap: 6,
  },
  reviewRewriteHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reviewLabelWarm: {
    fontSize: 12,
    fontWeight: '700',
    color: warmAccentText,
    flex: 1,
  },
  reviewImprovedText: {
    fontSize: 15,
    lineHeight: 23,
    fontWeight: '600',
    color: palette.ink,
  },
  reviewCiteBlock: {
    gap: 6,
  },
  reviewCiteLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
  },
  reviewCiteList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  reviewCitePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: palette.pineSoft,
    borderWidth: 1,
    borderColor: palette.pineBorder,
    maxWidth: '100%',
  },
  reviewCitePillText: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
    color: palette.pine,
  },
  reviewPrimaryActions: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 4,
  },
  reviewBtnPrimary: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.pill,
    backgroundColor: primarySolid,
    borderWidth: isDark ? 1 : 0,
    borderColor: palette.pineBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  reviewBtnPrimaryText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  reviewBtnSecondary: {
    flex: 1,
    minHeight: 46,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceSubtle,
    borderWidth: 1,
    borderColor: palette.hairline,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  reviewBtnSecondaryText: {
    fontSize: 14,
    fontWeight: '600',
    color: palette.ink,
  },
  reviewSubActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: palette.hairline,
  },
  reviewSubLink: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  reviewSubLinkText: {
    fontSize: 13,
    fontWeight: '600',
    color: palette.pine,
  },
  reviewCompleteLink: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    marginLeft: 'auto',
  },
  reviewCompleteText: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.pine,
  },
  onlineUpgradeCard: {
    gap: 10,
  },
  onlineUpgradeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  onlineUpgradeText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 20,
    color: palette.muted,
  },

  // ---- Quiet Text ----
  quietStack: {
    gap: 14,
    maxWidth: 760,
    width: '100%',
    alignSelf: 'center',
  },
  quietHeaderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 16,
    borderRadius: 18,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    ...glassShadow,
  },
  quietHeaderCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  quietHeaderTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 16,
    fontWeight: '700',
    color: palette.ink,
  },
  quietHeaderSub: {
    fontSize: 12,
    color: palette.muted,
  },
  backToVoiceBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: palette.pineSoft,
    borderWidth: 1,
    borderColor: palette.pineBorder,
  },
  backToVoiceText: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.pine,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    minHeight: 40,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  chipActive: {
    backgroundColor: palette.pineSoft,
    borderColor: palette.pine,
  },
  chipText: {
    fontSize: 13,
    fontWeight: '600',
    color: palette.muted,
  },
  chipTextActive: {
    color: palette.pine,
    fontWeight: '700',
  },
  callPreset: {
    minHeight: 44,
    borderRadius: 16,
    backgroundColor: primarySolid,
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  presetGrid: {
    gap: 12,
  },
  presetGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  presetCard: {
    gap: 8,
  },
  presetCardWide: {
    width: '48.5%',
  },
  presetMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  presetTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 16,
    fontWeight: '700',
    color: palette.ink,
  },
  presetDesc: {
    fontSize: 13,
    lineHeight: 20,
    color: palette.muted,
  },
  readTalk: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 18,
    borderRadius: 20,
    backgroundColor: primarySolid,
    borderWidth: isDark ? 1 : 0,
    borderColor: palette.pineBorder,
    gap: 14,
  },
  readTitle: { fontSize: 17, lineHeight: 23, color: '#FFFFF8', fontWeight: '700' },
  readMeta: { fontSize: 13, lineHeight: 20, color: '#CCEADB' },
  readBadge: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFF1CE',
    width: 44,
    height: 44,
    borderRadius: 16,
  },
  advisorStack: {
    gap: 14,
  },
  advisorResultStack: {
    gap: 10,
  },
  formLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.ink,
    marginBottom: 8,
  },
  formLabelSpaced: {
    marginTop: 14,
  },
  textArea: {
    minHeight: 96,
    padding: 14,
    borderRadius: 14,
    backgroundColor: inputBg,
    borderWidth: 1,
    borderColor: palette.hairlineStrong,
    fontSize: 14,
    lineHeight: 22,
    color: palette.ink,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  advisorBtnWrap: {
    marginTop: 14,
  },

  // ---- Sheets Shared Styles ----
  sheetStack: {
    gap: 12,
  },
  sheetFooterRow: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
  },
  sheetFooterBtn: {
    flex: 1,
  },
  pickerSection: {
    gap: 10,
  },
  pickerSectionTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.muted,
  },
  pickerBookCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  pickerBookMeta: {
    fontSize: 12,
    color: palette.muted,
  },
  pickerSelectBtn: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: palette.pineSoft,
    borderWidth: 1,
    borderColor: palette.pineBorder,
    flexShrink: 0,
  },
  pickerSelectBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.pine,
  },
  pickerWholeBookBtn: {
    backgroundColor: primarySolid,
    borderRadius: radius.pill,
  },
  pickerStepNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: palette.hairline,
  },
  pickerStepCenterLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: palette.muted,
  },
  pickerStepSpacer: {
    width: 56,
  },
  pickerBookGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 10,
  },
  pickerGridCard: {
    width: '48.5%',
    backgroundColor: palette.surfaceTranslucent,
    borderRadius: 16,
    padding: 10,
    borderWidth: 1,
    borderColor: palette.hairline,
    gap: 8,
    ...glassShadow,
  },
  pickerGridTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  pickerGridCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  pickerGridTagShelf: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: palette.pineSoft,
  },
  pickerGridTagShelfText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.pine,
  },
  pickerGridTagBuiltin: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: palette.warmSoft,
  },
  pickerGridTagBuiltinText: {
    fontSize: 12,
    fontWeight: '600',
    color: warmAccentText,
  },
  pickerGridTitle: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600',
    color: palette.ink,
  },
  pickerGridBarTrack: {
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.06)',
    overflow: 'hidden',
  },
  pickerGridBarFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  pickerChapterCardsWrap: {
    gap: 8,
  },
  pickerChapterCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  pickerChapterCardActive: {
    borderColor: palette.pine,
    borderWidth: 1.5,
    backgroundColor: palette.pineSoft,
  },
  pickerChapterTitleActive: {
    color: palette.pine,
    fontWeight: '700',
  },
  pickerChapterBadgeCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pickerChapterBadgeCircleActive: {
    backgroundColor: primarySolid,
  },
  pickerChapterChev: {
    fontSize: 16,
    lineHeight: 18,
    color: palette.subtle,
    fontWeight: '600',
  },
  pickerBackBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: palette.pineSoft,
  },
  pickerBackBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.pine,
  },
  pickerDetailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 18,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  pickerDetailTitle: {
    fontFamily: DAWN_SERIF,
    fontSize: 16,
    fontWeight: '700',
    color: palette.ink,
  },
  pickerDetailProgress: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.pine,
  },
  pickerSearchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    minHeight: 44,
    borderRadius: radius.pill,
    backgroundColor: inputBg,
    borderWidth: 1,
    borderColor: palette.hairlineStrong,
  },
  pickerSearchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    color: palette.ink,
    paddingVertical: 6,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null),
  },
  pickerSearchClear: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
  },
  pickerCatRow: {
    gap: 8,
    paddingVertical: 2,
  },
  pickerCatChip: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  pickerCatChipActive: {
    backgroundColor: primarySolid,
    borderColor: isDark ? palette.pineBorder : primarySolid,
  },
  pickerCatChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: palette.muted,
  },
  pickerCatChipTextActive: {
    color: '#FFFFFF',
  },
  pickerEmptyWrap: {
    alignItems: 'center',
    gap: 10,
    paddingVertical: 24,
  },
  pickerEmptyText: {
    fontSize: 13,
    color: palette.muted,
    textAlign: 'center',
  },
  pickerChapterTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    color: palette.ink,
  },
  pickerChapterAction: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.warm,
    flexShrink: 0,
  },

  // ---- Grounding Sheet ----
  groundMountCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.pineSoft,
    borderWidth: 1,
    borderColor: palette.pineBorder,
    gap: 8,
  },
  groundMountHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  groundMountTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: palette.pine,
  },
  groundMountSerifQuote: {
    fontFamily: DAWN_SERIF,
    fontSize: 13,
    lineHeight: 20,
    color: palette.ink,
  },
  groundBoundInnerRow: {
    gap: 6,
  },
  focusReviewCardDawn: {
    borderRadius: 22,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
    padding: 16,
    gap: 12,
    ...glassShadow,
  },
  reviewTitleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  reviewDawnHeading: {
    fontFamily: DAWN_SERIF,
    fontSize: 16,
    fontWeight: '700',
    color: palette.ink,
  },
  groundSheetBookCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  groundSheetChapter: {
    fontSize: 13,
    color: palette.muted,
  },
  groundSheetMetaTags: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  groundSectionBox: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.surfaceSubtle,
    borderWidth: 1,
    borderColor: palette.hairline,
    gap: 6,
  },
  groundSectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: palette.muted,
  },
  groundMethodTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.ink,
  },
  groundMethodBody: {
    fontSize: 13,
    lineHeight: 20,
    color: palette.muted,
  },
  groundSampleBox: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.warmSoft,
    borderWidth: 1,
    borderColor: palette.warmBorder,
    gap: 6,
  },
  groundSampleLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: warmAccentText,
  },
  groundSampleText: {
    fontSize: 13,
    lineHeight: 20,
    color: palette.ink,
  },
  groundScopeSection: {
    gap: 8,
  },
  scopeOptionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  scopeOptionCardActive: {
    backgroundColor: palette.pineSoft,
    borderColor: palette.pine,
    borderWidth: 1.5,
  },
  scopeOptionCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  scopeOptionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: palette.ink,
  },
  scopeOptionTitleActive: {
    color: palette.pine,
    fontWeight: '700',
  },
  scopeOptionDesc: {
    fontSize: 12,
    lineHeight: 18,
    color: palette.muted,
  },
  scopeRadioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: palette.hairlineStrong,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scopeRadioOuterActive: {
    borderColor: primarySolid,
    backgroundColor: primarySolid,
  },

  // ---- More Preferences Sheet ----
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  prefCopy: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  prefTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: palette.ink,
  },
  prefSub: {
    fontSize: 12,
    lineHeight: 18,
    color: palette.muted,
  },
  prefSection: {
    gap: 8,
    padding: 14,
    borderRadius: 16,
    backgroundColor: palette.surfaceTranslucent,
    borderWidth: 1,
    borderColor: palette.hairline,
  },
  prefActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  prefActionBtn: {
    minWidth: 130,
  },

  // ---- Preview Modal Checkboxes ----
  previewCheckRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 36,
  },
  previewCheckbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: palette.hairlineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewCheckboxChecked: {
    backgroundColor: primarySolid,
    borderColor: primarySolid,
  },
  previewDangerText: {
    color: dangerText,
  },
});
}
