import { summarizeValidatedBackup } from '../src/application/settingsUseCases';
import {
  getPersistedAddedSourceProbe,
  hasPersistedChannelSpeedSort,
  type SourceProbeResult,
} from '../src/application/sourceRecommendationEngine';
import {
  resolveSourceLatencyBadge,
  shouldAutoSortSourcesBySpeed,
  sortSwitchableSources,
} from '../src/components/store/sourceSwitcherLogic';
import { checkOpenAIRealtimeConnection } from '../src/infrastructure/voice/openaiRealtimeTransport';
import { getCuratedVideoQuality, getVideoSourceAccess, hasPlayableVideoItems } from '../src/application/videoSourceAccess';
import { fetchVideoSourceCatalog } from '../src/infrastructure/video/m3uPlaylistClient';
import { hasCallContent, countVoiceSessionAudios } from '../src/domain/practiceHistory';
import { DataPrivacy } from '../src/components/DataPrivacy';
import { SettingsDataVaultCard } from '../src/components/SettingsDataVaultCard';
import { parseComicChapterManifest } from '../src/components/reader/comicManifest';
import { SettingsTextServiceCard } from '../src/components/SettingsTextServiceCard';
import { backupFileName, backupSizeInBytes, saveMobileBackup } from '../src/platform/backupFile';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SwitchIndicator } from '../src/components/SwitchIndicator';
import {
  isOpenAIRealtimeDirectEndpoint,
  liveDestination,
  openAIRealtimeBrokerAddressIssue,
  openAIRealtimeDirectAddressIssue,
  openAIRealtimeDirectApiKeyIssue,
  openAIRealtimeModelIssue,
  serviceAddressIssue,
} from '../src/domain/serviceAddress';
import { GeminiSetupSheet, GoogleServiceNotice, checkLiveConnection } from '../src/components/GeminiSetupSheet';
import { OpenAISetupSheet, OpenAIServiceNotice } from '../src/components/OpenAISetupSheet';
import { ModelPickerSheet } from '../src/components/ModelPickerSheet';
import { VoiceOrbStyleSheet, VOICE_ORB_STYLE_LABELS } from '../src/components/VoiceOrbStyleSheet';
import { getAppRuntime, resolveEnvDefaultBookSource } from '../src/bootstrap';
import { credentialStorageNotice } from '../src/platform/credentialStorage';
import { isGoogleVoiceEndpoint } from '../src/infrastructure/voice/googleNarration';
import { openAIAndroidCheckEnabled } from '../src/platform/openAIAndroidCheckEnabled';
import { useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import type { ExportBackupResult } from '../src/application';
import {
  BackIcon,
  Badge,
  BookIcon,
  BookmarkIcon,
  CheckIcon,
  ChevronIcon,
  CompassIcon,
  CopyIcon,
  FlameIcon,
  GhostButton,
  LivingVoiceWaveIcon,
  LockIcon,
  MicIcon,
  PlusIcon,
  PrimaryButton,
  RefreshIcon,
  SecondaryButton,
  SheetModal,
  ShieldIcon,
  SparkIcon,
  VoiceOrb,
  useReduceMotion,
  useResponsiveLayout,
} from '../src/components';
import {
  AI_PROVIDER_TEMPLATES,
  type AIProviderTemplate,
} from '../src/content/coachPresets';
import {
  LATEST_BACKUP_SCHEMA_VERSION,
  SUPPORTED_BACKUP_SCHEMA_VERSIONS,
} from '../src/domain/schemas';
import {
  DEFAULT_GEMINI_LIVE_VOICE,
  GEMINI_LIVE_VOICE_OPTIONS,
  normalizeTtsRate,
} from '../src/domain/speechFormatting';
import { getVoicePaletteEntry } from '../src/content/voicePalette';
import {
  OPENAI_OFFICIAL_BASE_URL,
  OPENAI_REALTIME_MODEL,
  OPENAI_REALTIME_MODEL_OPTIONS,
  OPENAI_REALTIME_PROVIDER_ID,
  OPENAI_REALTIME_TRANSPORT,
  getOpenAIRealtimeVoiceLabel,
  getOpenAIRealtimeVoiceOption,
} from '../src/domain/types';
import type {
  BackupSnapshot,
  BookSourceAuthType,
  BookSourceMediaKind,
} from '../src/domain/types';
import {
  getCuratedPresetsByMediaKind,
  getSourceCatalogKey,
  getSourceDisplayName,
  groupCuratedPresets,
  isAdultCuratedSource,
  matchesCuratedSourceQuery,
  isUnavailableCuratedSource,
  resolveSourceMediaKind,
  type CuratedSourcePreset,
} from '../src/content/curatedBookSources';
import { SourceMarketFilters, type SourceMarketFilter } from '../src/components/store/SourceMarketFilters';
import { PremiumSourceBadge, usePremiumSourcePulse } from '../src/components/store/PremiumSourceBadge';
import { isChapterLimitedNovelCatalogUrl } from '../src/infrastructure/bookSource/mainlandNovelSources';
import {
  LEGACY_BACKUP_READING_STATE_WARNING,
  USER_INTEREST_OPTIONS,
  useAppStore,
  type BackupImportSummaryPreview,
  type BackupReadingCounts,
  type BookSourceSummary,
} from '../src/state/useAppStore';
import { colors, pageGlow, resolveTouchHitSlop, typography, type AppSurfacePalette } from '../src/theme/tokens';
import { applyLauncherIcon } from '../src/platform/appearanceIcon';
import { iconFor } from '../src/theme/presets';
import { AppearanceButton } from '../src/components/AppearanceButton';
import { useAppTheme } from '../src/components/useAppTheme';
import { useIndicatorTrack, useSlidingIndicator } from '../src/components/useSlidingIndicator';

const GEMINI_LIVE_TEMPLATE: AIProviderTemplate =
  AI_PROVIDER_TEMPLATES.find((p) => p.id === 'gemini-live') ??
  AI_PROVIDER_TEMPLATES[0]!;

const REALTIME_VOICE_PROVIDERS = [
  { id: 'google', label: 'Google Gemini Live', shortTitle: 'Gemini Live', sub: 'Google 官方' },
  { id: 'openai', label: 'OpenAI Realtime', shortTitle: 'OpenAI Realtime', sub: '密钥 / 中转' },
] as const;
type RealtimeVoiceProvider = (typeof REALTIME_VOICE_PROVIDERS)[number]['id'];

const DAWN_SERIF_STACK =
  '"Songti SC", "STSong", "Source Han Serif SC", "Noto Serif SC", "NSimSun", "SimSun", Georgia, serif';
const DAWN_TITLE_FONT =
  Platform.OS === 'web' ? DAWN_SERIF_STACK : typography.fontFamily.serif;
const DAWN_MONO_FONT =
  Platform.OS === 'web'
    ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
    : Platform.OS === 'ios'
      ? 'Menlo'
      : 'monospace';

const SETTINGS_CABINS = [
  { key: 0 as const, label: '语音', hint: '实时语音通话与朗读音色' },
  { key: 1 as const, label: '文字', hint: '对话与查书模型服务配置' },
  { key: 2 as const, label: '书源', hint: '在线书源、漫源与片源管理' },
  { key: 3 as const, label: '数据', hint: '本机备份、隐私与版本更新' },
] as const;

const BOOK_SOURCE_AUTH_OPTIONS: readonly {
  value: BookSourceAuthType;
  badgeLabel: string;
  chipLabel: string;
}[] = [
  { value: 'bearer', badgeLabel: 'Bearer Token', chipLabel: 'Bearer Token（推荐）' },
  { value: 'basic', badgeLabel: 'Basic 账密', chipLabel: 'Basic 账号密码' },
  { value: 'none', badgeLabel: '免密', chipLabel: '无鉴权' },
];

function getBookSourceAuthBadgeLabel(authType: BookSourceAuthType): string {
  switch (authType) {
    case 'bearer':
      return 'Bearer Token';
    case 'basic':
      return 'Basic 账密';
    case 'none':
      return '免密';
  }
}

function formatBookSourceSyncTime(
  iso: string | null | undefined
): string | null {
  if (!iso || typeof iso !== 'string') return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso.slice(0, 16).replace('T', ' ');
  }
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  const hours = String(parsed.getHours()).padStart(2, '0');
  const minutes = String(parsed.getMinutes()).padStart(2, '0');
  return `${month}-${day} ${hours}:${minutes}`;
}

const SOURCE_MEDIA_ORDER: readonly BookSourceMediaKind[] = [
  'book',
  'comic',
  'video',
  'drama',
];

interface SourceMediaVisual {
  shortLabel: string;
  goLabel: string;
  marketSubtitle: string;
  customSubtitle: string;
  emptySubtitle: string;
  unit: string;
  lightAccent: string;
  lightSoft: string;
  lightBorder: string;
  lightWash: string;
  darkAccent: string;
  darkSoft: string;
  darkBorder: string;
  darkWash: string;
}

const SOURCE_MEDIA_VISUALS: Record<BookSourceMediaKind, SourceMediaVisual> = {
  book: {
    shortLabel: '书籍',
    goLabel: '去逛书城',
    marketSubtitle: '一键导入中文书源',
    customSubtitle: 'Calibre · OPDS · 自建',
    emptySubtitle: '从精选书源市场一键挑一个，马上就能阅读与查书',
    unit: '本',
    lightAccent: '#1F5F46',
    lightSoft: 'rgba(31, 95, 70, 0.11)',
    lightBorder: 'rgba(31, 95, 70, 0.28)',
    lightWash: 'rgba(31, 95, 70, 0.14)',
    darkAccent: '#3DD19A',
    darkSoft: 'rgba(61, 209, 154, 0.16)',
    darkBorder: 'rgba(61, 209, 154, 0.34)',
    darkWash: 'rgba(61, 209, 154, 0.20)',
  },
  comic: {
    shortLabel: '漫画',
    goLabel: '去挑漫',
    marketSubtitle: '双模条漫与日漫源',
    customSubtitle: 'Komga · Kavita · RSS',
    emptySubtitle: '从精选漫画市场挑一个源，支持无间隙条漫与双页阅读',
    unit: '部',
    lightAccent: '#C46F3E',
    lightSoft: 'rgba(196, 111, 62, 0.12)',
    lightBorder: 'rgba(196, 111, 62, 0.28)',
    lightWash: 'rgba(217, 130, 82, 0.15)',
    darkAccent: '#F0A36B',
    darkSoft: 'rgba(240, 163, 107, 0.16)',
    darkBorder: 'rgba(240, 163, 107, 0.34)',
    darkWash: 'rgba(240, 163, 107, 0.18)',
  },
  video: {
    shortLabel: '影视',
    goLabel: '看片单',
    marketSubtitle: '高清点播与直播线路',
    customSubtitle: 'MacCMS · M3U · 自建',
    emptySubtitle: '从精选影视市场一键添加高清片源，打开片单即可播放',
    unit: '部',
    lightAccent: '#356192',
    lightSoft: 'rgba(53, 97, 146, 0.11)',
    lightBorder: 'rgba(53, 97, 146, 0.28)',
    lightWash: 'rgba(53, 97, 146, 0.14)',
    darkAccent: '#75A8E8',
    darkSoft: 'rgba(117, 168, 232, 0.16)',
    darkBorder: 'rgba(117, 168, 232, 0.34)',
    darkWash: 'rgba(117, 168, 232, 0.18)',
  },
  drama: {
    shortLabel: '短剧',
    goLabel: '看短剧',
    marketSubtitle: '热门短剧与 AI 漫剧',
    customSubtitle: 'MacCMS · 短剧接口',
    emptySubtitle: '从精选短剧市场一键挑一个，马上就能竖屏连刷短剧',
    unit: '部',
    lightAccent: '#7B4E93',
    lightSoft: 'rgba(123, 78, 147, 0.11)',
    lightBorder: 'rgba(123, 78, 147, 0.28)',
    lightWash: 'rgba(123, 78, 147, 0.14)',
    darkAccent: '#C18EE0',
    darkSoft: 'rgba(193, 142, 224, 0.16)',
    darkBorder: 'rgba(193, 142, 224, 0.34)',
    darkWash: 'rgba(193, 142, 224, 0.18)',
  },
};

function formatSourceHostLabel(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '本地源';
  try {
    const parsed = new URL(trimmed);
    const cleanHost = parsed.hostname.replace(/^www\./i, '');
    const parts = cleanHost.split('.');
    if (cleanHost.length > 26 && parts.length >= 3) {
      return parts.slice(-2).join('.');
    }
    return cleanHost || trimmed;
  } catch {
    return trimmed.slice(0, 28);
  }
}

function extractBookSourceOriginSafe(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return null;
  }
}

function isPublicInternetBookSourceUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.lan') ||
    host.endsWith('.internal') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return false;
  }
  return true;
}

const EXPECTED_BACKUP_TABLES = [
  { key: 'daily_checkins', label: '每日打卡' },
  { key: 'thought_records', label: '认知排雷' },
  { key: 'reward_events', label: '奖励事件' },
  { key: 'xp_ledger', label: 'XP 流水' },
  { key: 'curriculum_progress', label: '情景进度' },
  { key: 'care_profiles', label: '人际档案' },
  { key: 'care_notes', label: '照顾流水' },
  { key: 'coach_sessions', label: '对练会话' },
  { key: 'coach_messages', label: '对练消息' },
  { key: 'knowledge_items', label: '个人知识库' },
  { key: 'voice_sessions', label: '语音会话' },
] as const;

const SUPPORTED_BACKUP_VERSION_LABEL = SUPPORTED_BACKUP_SCHEMA_VERSIONS.map(
  (v) => `v${v}`
).join(' / ');

const BACKUP_AUDIO_PRIVACY_REMINDER =
  '备份文件未加密，可能包含对话、手账、书籍原文、封面和录音。请只保存在自己信任的位置。';

const LIGHT_BACKUP_NOTICE = '文件未加密。用轻量备份恢复会覆盖现有记录，包括通话录音。';

const BACKUP_AUDIO_SCOPE_NOTICE =
  '可迁移的短录音会写入文件。仅存在原设备的录音无法在新设备回放。';


const LARGE_JSON_PREVIEW_CHAR_LIMIT = 16_000;

function formatBackupByteSize(byteLen: number): string {
  if (!Number.isFinite(byteLen) || byteLen <= 0) return '0 B';
  if (byteLen < 1024) return `${Math.round(byteLen)} B`;
  if (byteLen < 1024 * 1024) return `${(byteLen / 1024).toFixed(1)} KB`;
  return `${(byteLen / (1024 * 1024)).toFixed(2)} MB`;
}

type PickBackupJsonResult =
  | { status: 'picked'; fileName: string; sizeBytes: number; text: string }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

async function pickLocalBackupJsonFile(): Promise<PickBackupJsonResult> {
  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    return new Promise<PickBackupJsonResult>((resolve) => {
      try {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.style.display = 'none';
        let settled = false;
        let focusTimer: ReturnType<typeof setTimeout> | null = null;
        const onWindowFocus = () => {
          focusTimer = setTimeout(() => {
            if (!settled && (!input.files || input.files.length === 0)) {
              finish({ status: 'cancelled' });
            }
          }, 350);
        };
        const finish = (result: PickBackupJsonResult) => {
          if (settled) return;
          settled = true;
          if (focusTimer !== null) {
            clearTimeout(focusTimer);
            focusTimer = null;
          }
          if (typeof window !== 'undefined') {
            window.removeEventListener('focus', onWindowFocus);
          }
          if (input.parentNode) {
            input.parentNode.removeChild(input);
          }
          resolve(result);
        };
        if (typeof window !== 'undefined') {
          window.addEventListener('focus', onWindowFocus, { once: true });
        }
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file) {
            finish({ status: 'cancelled' });
            return;
          }
          try {
            const text = await file.text();
            finish({
              status: 'picked',
              fileName: file.name || 'backup.json',
              sizeBytes: file.size || text.length,
              text,
            });
          } catch {
            finish({ status: 'error', message: '读取本地 JSON 备份文件失败' });
          }
        };
        input.oncancel = () => finish({ status: 'cancelled' });
        document.body.appendChild(input);
        input.click();
      } catch {
        resolve({ status: 'error', message: '当前浏览器环境暂不支持文件选择，请直接粘贴 JSON' });
      }
    });
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const docPicker = require('expo-document-picker') as
      | {
          getDocumentAsync?: (opts?: {
            type?: string | string[];
            copyToCacheDirectory?: boolean;
            multiple?: boolean;
          }) => Promise<{
            canceled?: boolean;
            assets?: { name?: string; uri?: string; size?: number }[] | null;
          }>;
        }
      | undefined;
    if (!docPicker?.getDocumentAsync) {
      return { status: 'error', message: '当前环境不支持文件选择器，请粘贴 JSON 文本' };
    }
    const picked = await docPicker.getDocumentAsync({
      type: ['application/json', 'text/plain', '*/*'],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (picked.canceled || !picked.assets || picked.assets.length === 0) {
      return { status: 'cancelled' };
    }
    const asset = picked.assets[0]!;
    const uri = asset.uri;
    if (!uri) {
      return { status: 'error', message: '未获取到文件路径，请重试' };
    }
    let text: string | null = null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fsMod = require('expo-file-system') as
        | {
            File?: new (u: string) => { text?: () => Promise<string> };
            readAsStringAsync?: (u: string) => Promise<string>;
          }
        | undefined;
      if (typeof fsMod?.File === 'function') {
        const fileObj = new fsMod.File(uri);
        if (typeof fileObj.text === 'function') {
          text = await fileObj.text();
        }
      }
      if (text === null && typeof fsMod?.readAsStringAsync === 'function') {
        text = await fsMod.readAsStringAsync(uri);
      }
    } catch {
      // fallback to fetch(uri)
    }
    if (text === null) {
      const resp = await fetch(uri);
      text = await resp.text();
    }
    return {
      status: 'picked',
      fileName: asset.name || 'backup.json',
      sizeBytes: asset.size ?? text.length,
      text,
    };
  } catch {
    return { status: 'error', message: '读取备份文件失败，请尝试粘贴 JSON 文本' };
  }
}

interface ParsedBackupPreview {
  schemaVersion: number;
  exportedAt: string;
  counts: { key: string; label: string; count: number }[];
  totalRows: number;
  embeddedAudioCount: number;
  localOnlyAudioCount: number;
  hasReadingState: boolean;
  readingCounts?: BackupReadingCounts;
  userInterestsCount: number;
  userInterestLabels: string[];
  bookCoversCount: number;
  legacyWarning?: string;
  comicWarning?: string;
  comicPageCount: number;
  comicPositionCount: number;
}

function buildBackupPreviewFromSnapshot(
  snapshot: BackupSnapshot,
  summary: BackupImportSummaryPreview
): ParsedBackupPreview {
  const counts: { key: string; label: string; count: number }[] = [];
  let totalRows = 0;

  for (const spec of EXPECTED_BACKUP_TABLES) {
    const countFromSummary = summary.tableCounts?.[spec.key];
    const rows = snapshot.tables[spec.key];
    const len =
      typeof countFromSummary === 'number'
        ? countFromSummary
        : Array.isArray(rows)
          ? rows.length
          : 0;
    counts.push({ key: spec.key, label: spec.label, count: len });
    totalRows += len;
  }

  const audioCounts = countVoiceSessionAudios(snapshot.tables.voice_sessions);
  const rawInterests = snapshot.readingState?.userInterests ?? [];
  const interestLabelMap = new Map<string, string>(
    USER_INTEREST_OPTIONS.map((opt) => [opt.id, opt.label])
  );
  const userInterestLabels = rawInterests.map(
    (id) => interestLabelMap.get(id) ?? id
  );
  const rawCovers = snapshot.readingState?.bookCoversByBookId ?? {};
  const bookCoversCount = new Set([...Object.keys(rawCovers), ...Object.keys(snapshot.readingState?.personalCoversByBookId ?? {})]).size;

  return {
    schemaVersion: snapshot.schemaVersion,
    exportedAt: snapshot.exportedAt,
    counts,
    totalRows,
    embeddedAudioCount: audioCounts.embeddedAudioCount,
    localOnlyAudioCount: audioCounts.localOnlyAudioCount,
    hasReadingState: summary.hasReadingState,
    readingCounts: summary.readingCounts,
    userInterestsCount: rawInterests.length,
    userInterestLabels,
    bookCoversCount,
    legacyWarning: summary.legacyWarning,
    comicWarning: summary.comicWarning,
    comicPageCount: snapshot.comicAssets?.length ?? 0,
    comicPositionCount: snapshot.readingState?.comicPageProgress?.length ?? 0,
  };
}

function buildEndpointTestSignature(fields: {
  providerId: string;
  endpointName: string;
  baseUrl: string;
  modelName: string;
  requiresApiKey: boolean;
}): string {
  return JSON.stringify([
    fields.providerId.trim(),
    fields.endpointName.trim(),
    fields.baseUrl.trim(),
    fields.modelName.trim(),
    fields.requiresApiKey,
  ]);
}

export default function SettingsScreen(): React.JSX.Element {
  const secretLocation = credentialStorageNotice(getAppRuntime().secretStore).label;
  const router = useRouter();
  const { isWide, horizontalPadding, width } = useResponsiveLayout();
  const { theme: uiTheme, isDark: isObsidianTheme, palette: activePalette, setTheme: setUiTheme } = useAppTheme();
  const styles = useMemo(() => createStyles(activePalette, isObsidianTheme), [activePalette, isObsidianTheme]);
  const iconPineColor = activePalette.pine;
  const iconMutedColor = activePalette.muted;
  const { section, sourceTab, market } = useLocalSearchParams<{
    section?: string;
    sourceTab?: string;
    market?: string;
  }>();
  const tab = section === 'books' ? 2 : section === 'data' ? 3 : section === 'text' ? 1 : 0;
  const [setup, setSetup] = useState(false);
  const [openAISetup, setOpenAISetup] = useState(false);
  const [orbStyleOpen, setOrbStyleOpen] = useState(false);
  const [screenFocused, setScreenFocused] = useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setScreenFocused(true);
      return () => setScreenFocused(false);
    }, [])
  );
  const [advanced, setAdvanced] = useState(false);
  const [confirmVoice, setConfirmVoice] = useState(false);
  const [confirmText, setConfirmText] = useState(false);
  const textRequest = useRef<AbortController | null>(null);
  const [checking, setChecking] = useState(false);
  const probeRef = useRef<AbortController | null>(null);
  useEffect(() => () => {
    probeRef.current?.abort();
    textRequest.current?.abort();
  }, []);

  const initialized = useAppStore((s) => s.initialized);
  const loading = useAppStore((s) => s.loading);
  const bootstrap = useAppStore((s) => s.bootstrap);
  const activeEndpoint = useAppStore((s) => s.activeEndpoint);
  const activeEndpointHasApiKey = useAppStore((s) => s.activeEndpointHasApiKey);
  const voiceEndpoint = useAppStore((s) => s.voiceEndpoint);
  const hasVoiceApiKey = useAppStore((s) => s.hasVoiceApiKey);
  const openAIEndpoint = voiceEndpoint?.providerId === OPENAI_REALTIME_PROVIDER_ID ? voiceEndpoint : null;
  const channelDiagnostics = useAppStore((s) => s.channelDiagnostics);
  const voicePreferences = useAppStore((s) => s.voicePreferences);
  const voiceOrbStyle = useAppStore((s) => s.voiceOrbStyle);
  const setVoiceOrbStyle = useAppStore((s) => s.setVoiceOrbStyle);
  const voiceLiveCoachingEnabled = useAppStore(
    (s) => s.voiceLiveCoachingEnabled
  );
  const setVoiceLiveCoachingEnabled = useAppStore(
    (s) => s.setVoiceLiveCoachingEnabled
  );
  const connectionTestResult = useAppStore((s) => s.connectionTestResult);
  const bookSources = useAppStore((s) => s.bookSources);
  const activeBookSourceId = useAppStore((s) => s.activeBookSourceId);
  const bookSourceCatalogs = useAppStore((s) => s.bookSourceCatalogs);
  const bookSourceCoversBySourceId = useAppStore(
    (s) => s.bookSourceCoversBySourceId
  );
  const bookSourceLoading = useAppStore((s) => s.bookSourceLoading);
  const bookSourceTestResult = useAppStore((s) => s.bookSourceTestResult);
  const bookSourceError = useAppStore((s) => s.bookSourceError);
  const userInterests = useAppStore((s) => s.userInterests);
  const personalCovers = useAppStore(s => s.personalCoversByBookId);
  const bookCoversByBookId = useAppStore((s) => s.bookCoversByBookId);
  const knowledgeItems = useAppStore((s) => s.knowledgeItems);
  const careProfiles = useAppStore((s) => s.careProfiles);
  const voiceSessions = useAppStore((s) => s.voiceSessions);
  const readingProgressByBook = useAppStore((s) => s.readingProgressByBook);
  const readingNotes = useAppStore((s) => s.readingNotes);
  const favoriteReplies = useAppStore((s) => s.favoriteReplies);
  const saveEndpointAndKey = useAppStore((s) => s.saveEndpointAndKey);
  const saveVoiceEndpoint = useAppStore((s) => s.saveVoiceEndpoint);
  const deleteVoiceEndpoint = useAppStore((s) => s.deleteVoiceEndpoint);
  const clearEndpointApiKey = useAppStore((s) => s.clearEndpointApiKey);
  const saveVoicePreferences = useAppStore((s) => s.saveVoicePreferences);
  const testEndpointConnection = useAppStore((s) => s.testEndpointConnection);
  const listAvailableModels = useAppStore((s) => s.listAvailableModels);
  const switchEndpointModel = useAppStore((s) => s.switchEndpointModel);
  const selectBookSource = useAppStore((s) => s.selectBookSource);
  const loadBookSourceCatalog = useAppStore((s) => s.loadBookSourceCatalog);
  const getCoverUriForCatalogBook = useAppStore(
    (s) => s.getCoverUriForCatalogBook
  );
  const saveBookSource = useAppStore((s) => s.saveBookSource);
  const deleteBookSource = useAppStore((s) => s.deleteBookSource);
  const testBookSourceConnection = useAppStore(
    (s) => s.testBookSourceConnection
  );
  const clearBookSourceTestResult = useAppStore(
    (s) => s.clearBookSourceTestResult
  );
  const exportBackup = useAppStore((s) => s.exportBackup);
  const previewBackup = useAppStore((s) => s.previewBackup);
  const importBackup = useAppStore((s) => s.importBackup);
  const showToast = useAppStore((s) => s.showToast);

  useEffect(() => {
    if (!initialized && !loading) {
      void bootstrap();
    }
  }, [initialized, loading, bootstrap]);

  const defaultTextTemplate = GEMINI_LIVE_TEMPLATE;
  const [providerId, setProviderId] = useState<string>(defaultTextTemplate.id);
  const [endpointName, setEndpointName] = useState<string>(
    'Google Gemini'
  );
  const [baseUrl, setBaseUrl] = useState<string>(defaultTextTemplate.baseUrl);
  const [modelName, setModelName] = useState<string>(defaultTextTemplate.model);
  const [requiresApiKey, setRequiresApiKey] = useState<boolean>(
    defaultTextTemplate.requiresApiKey
  );
  const [apiKeyDraft, setApiKeyDraft] = useState<string>('');
  const [showKey, setShowKey] = useState<boolean>(false);
  const [savingText, setSavingText] = useState<boolean>(false);
  const [testingText, setTestingText] = useState<boolean>(false);
  const [testedEndpointSignature, setTestedEndpointSignature] = useState<
    string | null
  >(null);
  const lastLoadedEndpointIdRef = useRef<string | null>(
    activeEndpoint?.id ?? null
  );

  // 板块 2：实时语音通道独立表单状态（默认 Google Gemini Live）
  const [voiceProviderId, setVoiceProviderId] = useState<string>(
    GEMINI_LIVE_TEMPLATE.id
  );
  const [voiceEndpointName, setVoiceEndpointName] = useState<string>(
    GEMINI_LIVE_TEMPLATE.name
  );
  const [voiceBaseUrl, setVoiceBaseUrl] = useState<string>(
    GEMINI_LIVE_TEMPLATE.baseUrl
  );
  const [voiceWsBaseUrl, setVoiceWsBaseUrl] = useState<string>(
    GEMINI_LIVE_TEMPLATE.wsBaseUrl ?? ''
  );
  const [voiceModelName, setVoiceModelName] = useState<string>(
    GEMINI_LIVE_TEMPLATE.voiceModel ?? GEMINI_LIVE_TEMPLATE.model
  );
  const [voiceApiKeyDraft, setVoiceApiKeyDraft] = useState<string>('');
  const [showVoiceKey, setShowVoiceKey] = useState<boolean>(false);
  const [savingVoice, setSavingVoice] = useState<boolean>(false);
  const [removingVoice, setRemovingVoice] = useState<boolean>(false);
  const [voiceProviderChoice, setVoiceProviderChoice] = useState<RealtimeVoiceProvider | null>(null);
  const [openAIConnModeChoice, setOpenAIConnModeChoice] = useState<'direct' | 'broker' | null>(null);
  const [openAIDirectBaseDraft, setOpenAIDirectBaseDraft] = useState<string | null>(null);
  const [openAIDirectWsDraft, setOpenAIDirectWsDraft] = useState<string | null>(null);
  const [openAIDirectModelDraft, setOpenAIDirectModelDraft] = useState<string | null>(null);
  const [openAIDirectKey, setOpenAIDirectKey] = useState('');
  const [showOpenAIDirectKey, setShowOpenAIDirectKey] = useState(false);
  const [openAIBrokerDraft, setOpenAIBrokerDraft] = useState<string | null>(null);
  const [openAIAccessCode, setOpenAIAccessCode] = useState('');
  const [openAIStatus, setOpenAIStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [modelPickerTarget, setModelPickerTarget] = useState<
    'voice_quick' | 'voice_form' | 'openai_direct_form' | 'text_form' | null
  >(null);

  // 板块 3：私有在线书源管理表单与交互状态（支持书籍 / 漫画 / 影视主源分区）
  const requestedSourceKind = sourceTab === 'comic' || sourceTab === 'video' || sourceTab === 'drama' || sourceTab === 'book' ? sourceTab : null;
  const [sourceMediaTab, setSourceMediaTab] =
    useState<BookSourceMediaKind>(requestedSourceKind ?? 'book');
  const [presetCategoryFilter, setPresetCategoryFilter] = useState<SourceMarketFilter>('all');
  const [presetSearchQuery, setPresetSearchQuery] = useState<string>('');
  const [sourceMarketOpen, setSourceMarketOpen] = useState(market === '1');
  const [sourceMarketError, setSourceMarketError] = useState<{ preset: CuratedSourcePreset; message: string } | null>(null);
  const marketResultsScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (!sourceMarketOpen) setSourceMarketError(null);
  }, [sourceMarketOpen]);
  useEffect(() => {
    marketResultsScroll.current?.scrollTo({ y: 0, animated: false });
  }, [presetSearchQuery, presetCategoryFilter, sourceMediaTab]);
  useEffect(() => {
    if (requestedSourceKind) {
      setSourceMediaTab(requestedSourceKind);
      setPresetCategoryFilter('all');
      setPresetSearchQuery('');
    }
    if (market === '1') setSourceMarketOpen(true);
  }, [requestedSourceKind, market]);
  const [customSourceFormOpen, setCustomSourceFormOpen] = useState<boolean>(false);
  const [expandedSourceMenuId, setExpandedSourceMenuId] = useState<string | null>(null);
  const [heroPulseSeq, setHeroPulseSeq] = useState<number>(0);
  const [addingPresetId, setAddingPresetId] = useState<string | null>(null);
  const [batchAddingMarket, setBatchAddingMarket] = useState<{ done: number; total: number } | null>(null);
  const [editingBookSourceId, setEditingBookSourceId] = useState<string | null>(
    null
  );
  const [bookSourceName, setBookSourceName] = useState<string>('');
  const [bookSourceUrl, setBookSourceUrl] = useState<string>('');
  const [bookSourceAuthType, setBookSourceAuthType] =
    useState<BookSourceAuthType>(sourceTab === 'video' || sourceTab === 'drama' ? 'none' : 'bearer');
  const [bookSourceUsername, setBookSourceUsername] = useState<string>('');
  const [bookSourceSecretDraft, setBookSourceSecretDraft] =
    useState<string>('');
  const [showBookSourceSecret, setShowBookSourceSecret] =
    useState<boolean>(false);
  const [savingBookSource, setSavingBookSource] = useState<boolean>(false);
  const [testingBookSource, setTestingBookSource] = useState<boolean>(false);
  const [clearingBookSourceSecret, setClearingBookSourceSecret] =
    useState<boolean>(false);
  const [testedBookSource, setTestedBookSource] = useState(false);
  const bookProbe = useRef<AbortController | null>(null);
  useEffect(() => () => { bookProbe.current?.abort(); }, []);
  const [deleteTargetBookSource, setDeleteTargetBookSource] =
    useState<BookSourceSummary | null>(null);
  const [deletingBookSource, setDeletingBookSource] = useState<boolean>(false);
  const [refreshingSourceId, setRefreshingSourceId] = useState<string | null>(
    null
  );
  const [dismissedBookSourceError, setDismissedBookSourceError] = useState<
    string | null
  >(null);

  // 导出抽屉状态
  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const currentBackupAudioCounts = useMemo(
    () => countVoiceSessionAudios(voiceSessions),
    [voiceSessions]
  );
  const [recordingChoice, setIncludeRecordings] = useState<boolean | null>(null);
  const includeRecordings = recordingChoice ?? !currentBackupAudioCounts.preferLight;
  const shelf = useAppStore(s => s.bookShelf);
  const hasLocalComics = useMemo(() => shelf.some(book => book.chapters.some(chapter =>
    chapter.cards.some(card => !!parseComicChapterManifest(card.rawSourceText)?.assetBookId)
  )), [shelf]);
  const [includeComicAssets, setIncludeComicAssets] = useState(true);
  const omitComicAssets = hasLocalComics && !includeComicAssets;
  const audioSizeHint = currentBackupAudioCounts.encodedBytes > 0
    ? `录音${currentBackupAudioCounts.unknown ? '至少' : '约'} ${formatBackupByteSize(currentBackupAudioCounts.encodedBytes)}。`
    : '';
  const [writingBackup, setWritingBackup] = useState(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportResult, setExportResult] = useState<ExportBackupResult | null>(
    null
  );

  // 导入抽屉状态（大文本用 Ref 承载，严禁在 onChangeText 同步重解析或全页重渲染）
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const importRawJsonRef = useRef<string>('');
  const [importInputKey, setImportInputKey] = useState<number>(0);
  const [importSelectedFileMeta, setImportSelectedFileMeta] = useState<{
    fileName: string;
    sizeBytes: number;
  } | null>(null);
  const [pickingImportFile, setPickingImportFile] = useState<boolean>(false);
  const [importPreview, setImportPreview] =
    useState<ParsedBackupPreview | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importIssues, setImportIssues] = useState<string[]>([]);
  const [importing, setImporting] = useState<boolean>(false);

  const clearConnectionTestStatus = () => {
    setTestedEndpointSignature(null);
    if (useAppStore.getState().connectionTestResult !== null) {
      useAppStore.setState({ connectionTestResult: null });
    }
  };

  const clearBookSourceTestStatus = () => {
    bookProbe.current?.abort();
    setTestedBookSource(false);
    setDismissedBookSourceError(useAppStore.getState().bookSourceError);
    clearBookSourceTestResult();
  };

  const editingBookSource = useMemo(
    () =>
      editingBookSourceId
        ? bookSources.find((s) => s.id === editingBookSourceId) ?? null
        : null,
    [editingBookSourceId, bookSources]
  );

  const bookSourceCredentialWillReset = useMemo(() => {
    if (!editingBookSource) return false;
    const prevOrigin = extractBookSourceOriginSafe(editingBookSource.catalogUrl);
    const nextOrigin = extractBookSourceOriginSafe(bookSourceUrl);
    const originChanged =
      prevOrigin !== null && nextOrigin !== null && prevOrigin !== nextOrigin;
    const usernameChanged =
      (editingBookSource.authType === 'basic' ||
        bookSourceAuthType === 'basic') &&
      (editingBookSource.username?.trim() ?? '') !== bookSourceUsername.trim();
    return originChanged || usernameChanged || editingBookSource.authType !== bookSourceAuthType;
  }, [
    editingBookSource,
    bookSourceUrl,
    bookSourceAuthType,
    bookSourceUsername,
  ]);

  const showPublicNoAuthPrivacyHint = useMemo(
    () =>
      bookSourceAuthType === 'none' &&
      isPublicInternetBookSourceUrl(bookSourceUrl),
    [bookSourceAuthType, bookSourceUrl]
  );

  // 若正在编辑的书源已不存在（如被移除或恢复数据后），自动重置回新建态并清理旧测试结果
  useEffect(() => {
    if (editingBookSourceId && !editingBookSource) {
      setEditingBookSourceId(null);
      setBookSourceSecretDraft('');
      setShowBookSourceSecret(false);
      setTestedBookSource(false);
      clearBookSourceTestResult();
    }
  }, [editingBookSourceId, editingBookSource, clearBookSourceTestResult]);

  useEffect(() => {
    if (bookSourceError === null && dismissedBookSourceError !== null) {
      setDismissedBookSourceError(null);
    }
  }, [bookSourceError, dismissedBookSourceError]);

  // 载入已保存的文字端点 activeEndpoint；端点切换时立即清空旧连接测试结果
  useEffect(() => {
    if (!activeEndpoint) {
      if (lastLoadedEndpointIdRef.current !== null) {
        lastLoadedEndpointIdRef.current = null;
        clearConnectionTestStatus();
      }
      return;
    }
    const endpointSwitched =
      lastLoadedEndpointIdRef.current !== null &&
      lastLoadedEndpointIdRef.current !== activeEndpoint.id;
    lastLoadedEndpointIdRef.current = activeEndpoint.id;

    setProviderId(activeEndpoint.providerId);
    setEndpointName(activeEndpoint.name);
    setBaseUrl(activeEndpoint.baseUrl);
    setModelName(activeEndpoint.model);
    setRequiresApiKey(activeEndpoint.requiresApiKey);

    const nextSig = buildEndpointTestSignature({
      providerId: activeEndpoint.providerId,
      endpointName: activeEndpoint.name,
      baseUrl: activeEndpoint.baseUrl,
      modelName: activeEndpoint.model,
      requiresApiKey: activeEndpoint.requiresApiKey,
    });
    if (endpointSwitched && testedEndpointSignature !== nextSig) {
      clearConnectionTestStatus();
    }
  }, [
    activeEndpoint?.id,
    activeEndpoint?.providerId,
    activeEndpoint?.name,
    activeEndpoint?.baseUrl,
    activeEndpoint?.model,
    activeEndpoint?.requiresApiKey,
  ]);

  // 载入已保存的独立语音端点 voiceEndpoint
  useEffect(() => {
    if (!voiceEndpoint || voiceEndpoint.providerId === OPENAI_REALTIME_PROVIDER_ID) return;
    setVoiceProviderId(voiceEndpoint.providerId);
    setVoiceEndpointName(voiceEndpoint.name);
    setVoiceBaseUrl(voiceEndpoint.baseUrl);
    setVoiceApiKeyDraft('');
    setShowVoiceKey(false);
    setVoiceWsBaseUrl(
      voiceEndpoint.wsBaseUrl ?? GEMINI_LIVE_TEMPLATE.wsBaseUrl ?? ''
    );
    setVoiceModelName(voiceEndpoint.model);
  }, [voiceEndpoint?.id]);

  const activeTemplate = useMemo(
    () =>
      AI_PROVIDER_TEMPLATES.find((p) => p.id === providerId) ??
      AI_PROVIDER_TEMPLATES[0]!,
    [providerId]
  );

  const isEditingSavedTextEndpoint =
    activeEndpoint !== null &&
    activeEndpoint.providerId === providerId &&
    activeEndpoint.requiresApiKey === requiresApiKey &&
    activeEndpoint.baseUrl === baseUrl.trim() &&
    activeEndpoint.model === modelName.trim();

  const isEditingSavedVoiceEndpoint =
    voiceEndpoint !== null &&
    openAIEndpoint === null &&
    voiceEndpoint.baseUrl === voiceBaseUrl.trim() &&
    voiceEndpoint.model === voiceModelName.trim() &&
    (voiceEndpoint.wsBaseUrl ?? '') === voiceWsBaseUrl.trim();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/care' as Href);
    }
  };

  const handleSelectTextTemplate = (tpl: AIProviderTemplate) => {
    clearConnectionTestStatus();
    setShowKey(false);
    if (tpl.id === providerId) return;
    setProviderId(tpl.id);
    setEndpointName(tpl.id === 'gemini-live' ? 'Google Gemini' : tpl.name);
    setBaseUrl(tpl.baseUrl);
    setModelName(tpl.model);
    setRequiresApiKey(tpl.requiresApiKey);
    setApiKeyDraft('');
  };

  const sharedConnection = Boolean(activeEndpoint && activeEndpoint.id === voiceEndpoint?.id);
  const canReuseTextKey = isEditingSavedTextEndpoint && activeEndpointHasApiKey && !sharedConnection;
  const canReuseTextHostKey = Boolean(
    activeEndpoint &&
      activeEndpointHasApiKey &&
      !sharedConnection &&
      !apiKeyDraft.trim() &&
      activeEndpoint.providerId === providerId &&
      activeEndpoint.baseUrl.trim() === baseUrl.trim() &&
      activeEndpoint.requiresApiKey === requiresApiKey
  );
  const canReuseVoiceHostKey = Boolean(
    voiceEndpoint &&
      !openAIEndpoint &&
      hasVoiceApiKey &&
      !voiceApiKeyDraft.trim() &&
      voiceEndpoint.providerId === (voiceProviderId || GEMINI_LIVE_TEMPLATE.id) &&
      voiceEndpoint.baseUrl.trim() === voiceBaseUrl.trim() &&
      (voiceEndpoint.wsBaseUrl ?? '').trim() === voiceWsBaseUrl.trim()
  );
  const busyText = testingText || savingText;
  const submitText = async (test: boolean) => {
    if (textRequest.current || busyText) return;
    const cleanUrl = baseUrl.trim();
    const cleanModel = modelName.trim();
    const key = apiKeyDraft.trim();
    const canReuse = canReuseTextKey && !key;
    const issue = serviceAddressIssue(cleanUrl, 'text', requiresApiKey || !!key || canReuse);
    if (issue) { showToast(issue, 'warning'); return; }
    if (!cleanModel || cleanModel.length > 160 || endpointName.trim().length > 100) {
      showToast('请检查服务名称和模型名称。模型名称不能为空。', 'warning');
      return;
    }
    if (/\s/.test(key) || (requiresApiKey && !canReuse && !key)) {
      showToast(sharedConnection ? '请单独填写文字密钥。现有语音连接将保留。' :
        '请填写当前服务的密钥。新地址或模型不能沿用旧密钥。', 'warning');
      return;
    }

    clearConnectionTestStatus();
    const abort = new AbortController();
    textRequest.current = abort;
    const name = endpointName.trim() || activeTemplate.name;
    const config = { providerId, baseUrl: cleanUrl, model: cleanModel, requiresApiKey };
    try {
      if (test) {
        setTestingText(true);
        const probe = await testEndpointConnection({
          ...config, signal: abort.signal,
          ...(canReuse ? { endpointId: activeEndpoint?.id } : { apiKey: key || null }),
        });
        if (abort.signal.aborted) return;
        if (!probe.ok) {
          setTestedEndpointSignature(currentEndpointSignature);
          return;
        }
      }

      if (abort.signal.aborted) return;
      const live = useAppStore.getState();
      if (live.activeEndpoint?.id !== activeEndpoint?.id ||
        live.voiceEndpoint?.id !== voiceEndpoint?.id) {
        showToast('连接配置已改变，请确认后重试。', 'warning');
        return;
      }
      setSavingText(true);
      const saved = await saveEndpointAndKey({
        ...config, id: sharedConnection ? undefined : activeEndpoint?.id,
        name, isActive: true, capabilities: ['text'],
        // Preserve legacy metadata only when editing the identical connection.
        ...(isEditingSavedTextEndpoint && activeEndpoint?.wsBaseUrl && !sharedConnection
          ? { wsBaseUrl: activeEndpoint.wsBaseUrl } : {}),
        ...(key ? { apiKey: key } : {}),
      });
      setApiKeyDraft('');
      setShowKey(false);
      if (test) {
        setTestedEndpointSignature(buildEndpointTestSignature({
          ...config, endpointName: saved.config.name, modelName: saved.config.model,
        }));
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      clearConnectionTestStatus();
      showToast(err instanceof Error && !key ? err.message : '连接或保存失败，请检查配置再试。', 'error');
    } finally {
      if (textRequest.current === abort) {
        textRequest.current = null;
        setTestingText(false);
        setSavingText(false);
      }
    }
  };

  const configured = Boolean(hasVoiceApiKey && voiceEndpoint);
  const officialGoogleVoiceEndpoint = Boolean(isGoogleVoiceEndpoint(voiceEndpoint));
  const googleReady = configured && officialGoogleVoiceEndpoint;
  const openAIReady = Boolean(configured && openAIEndpoint);
  const activeOpenAIHost = useMemo(() => {
    if (!openAIEndpoint) return '';
    try {
      return new URL(openAIEndpoint.wsBaseUrl?.trim() || openAIEndpoint.baseUrl.trim()).host;
    } catch {
      return '';
    }
  }, [openAIEndpoint]);
  const selectedVoiceProvider = voiceProviderChoice ?? (openAIEndpoint ? 'openai' : 'google');
  const openAIAvailable = Platform.OS === 'web' || Platform.OS === 'android';
  const openAIEndpointIsDirect = Boolean(openAIEndpoint && isOpenAIRealtimeDirectEndpoint(openAIEndpoint));
  const openAIConnMode: 'direct' | 'broker' =
    openAIConnModeChoice ?? (openAIEndpoint ? (openAIEndpointIsDirect ? 'direct' : 'broker') : 'direct');
  const openAIDirectBaseUrl =
    openAIDirectBaseDraft ??
    (openAIEndpointIsDirect ? openAIEndpoint?.baseUrl : undefined) ??
    OPENAI_OFFICIAL_BASE_URL;
  const openAIDirectWsUrl =
    openAIDirectWsDraft ??
    (openAIEndpointIsDirect ? (openAIEndpoint?.wsBaseUrl ?? '') : '');
  const openAIDirectModel =
    openAIDirectModelDraft ??
    (openAIEndpointIsDirect ? openAIEndpoint?.model : undefined) ??
    OPENAI_REALTIME_MODEL;
  const canReuseOpenAIDirectKey = Boolean(
    openAIEndpoint &&
      openAIEndpointIsDirect &&
      hasVoiceApiKey &&
      openAIDirectBaseUrl.trim() === openAIEndpoint.baseUrl.trim() &&
      openAIDirectWsUrl.trim() === (openAIEndpoint.wsBaseUrl ?? '').trim()
  );
  const openAIBrokerUrl =
    openAIBrokerDraft ?? (!openAIEndpointIsDirect ? openAIEndpoint?.baseUrl : undefined) ?? '';
  const canReuseOpenAIAccessCode = Boolean(
    openAIEndpoint &&
      !openAIEndpointIsDirect &&
      hasVoiceApiKey &&
      openAIBrokerUrl.trim() === openAIEndpoint.baseUrl.trim()
  );
  const voiceBusy = checking || savingVoice || removingVoice;
  const voiceDestination = liveDestination(voiceBaseUrl, voiceWsBaseUrl);
  const activeVoiceDestination = voiceEndpoint && !openAIEndpoint
    ? liveDestination(voiceEndpoint.baseUrl, voiceEndpoint.wsBaseUrl)
    : null;

  const selectVoiceProvider = (provider: RealtimeVoiceProvider) => {
    if (provider === selectedVoiceProvider) return;
    setVoiceProviderChoice(provider);
    setAdvanced(false);
    setVoiceApiKeyDraft('');
    setShowVoiceKey(false);
    setOpenAIAccessCode('');
    setOpenAIDirectKey('');
    setShowOpenAIDirectKey(false);
    setOpenAIStatus(null);
    if (!reduceMotion) {
      voiceEngineSwapOpacity.stopAnimation();
      voiceEngineSwapY.stopAnimation();
      voiceEngineSwapOpacity.setValue(0.25);
      voiceEngineSwapY.setValue(6);
      Animated.parallel([
        Animated.timing(voiceEngineSwapOpacity, {
          toValue: 1,
          duration: 230,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
        Animated.timing(voiceEngineSwapY, {
          toValue: 0,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
      ]).start();
    }
  };

  const checkOpenAIConnection = async () => {
    if (!openAIAvailable || voiceBusy || probeRef.current) return;
    const isDirectMode = openAIConnMode === 'direct';
    const abort = new AbortController();
    probeRef.current = abort;
    setOpenAIStatus(null);
    setChecking(true);
    try {
      if (isDirectMode) {
        const cleanBase = openAIDirectBaseUrl.trim() || OPENAI_OFFICIAL_BASE_URL;
        const cleanWs = openAIDirectWsUrl.trim();
        const cleanModel = openAIDirectModel.trim() || OPENAI_REALTIME_MODEL;
        const addrIssue = openAIRealtimeDirectAddressIssue(cleanBase, cleanWs || undefined);
        if (addrIssue) {
          setOpenAIStatus({ ok: false, message: addrIssue });
          return;
        }
        const modelIssue = openAIRealtimeModelIssue(cleanModel);
        if (modelIssue) {
          setOpenAIStatus({ ok: false, message: modelIssue });
          return;
        }
        const enteredKey = openAIDirectKey.trim();
        const resolvedKey =
          enteredKey ||
          (canReuseOpenAIDirectKey && openAIEndpoint
            ? await getAppRuntime().secretStore.getApiKey(openAIEndpoint.id)
            : null);
        if (abort.signal.aborted) return;
        if (!resolvedKey) {
          setOpenAIStatus({ ok: false, message: '请输入 OpenAI API 密钥或中转站密钥。' });
          return;
        }
        const keyIssue = openAIRealtimeDirectApiKeyIssue(resolvedKey);
        if (keyIssue) {
          setOpenAIStatus({ ok: false, message: keyIssue });
          return;
        }
        try {
          await checkOpenAIRealtimeConnection({
            direct: true,
            baseUrl: cleanBase,
            ...(cleanWs ? { wsBaseUrl: cleanWs } : {}),
            model: cleanModel,
            apiKey: resolvedKey,
            signal: abort.signal,
          });
        } catch (error) {
          if (!abort.signal.aborted) {
            setOpenAIStatus({
              ok: false,
              message:
                error instanceof Error
                  ? error.message
                  : 'OpenAI Realtime 连接检查失败，请检查密钥、网络与模型权限。',
            });
          }
          return;
        }
        if (abort.signal.aborted) return;
        const live = useAppStore.getState().voiceEndpoint;
        if (live?.id !== voiceEndpoint?.id || live?.updatedAt !== voiceEndpoint?.updatedAt) {
          setOpenAIStatus({ ok: false, message: '语音服务已更新，请确认配置后重试。' });
          return;
        }
        const needsSave =
          Boolean(enteredKey) ||
          !openAIEndpoint ||
          !openAIEndpointIsDirect ||
          openAIEndpoint.baseUrl.trim() !== cleanBase ||
          (openAIEndpoint.wsBaseUrl ?? '').trim() !== cleanWs ||
          openAIEndpoint.model.trim() !== cleanModel;
        if (needsSave) {
          setSavingVoice(true);
          await saveVoiceEndpoint({
            id: openAIEndpoint?.id,
            providerId: OPENAI_REALTIME_PROVIDER_ID,
            name: 'OpenAI Realtime',
            baseUrl: cleanBase,
            ...(cleanWs ? { wsBaseUrl: cleanWs } : {}),
            model: cleanModel,
            requiresApiKey: true,
            capabilities: [OPENAI_REALTIME_TRANSPORT],
            targetChannel: OPENAI_REALTIME_TRANSPORT,
            apiKey: resolvedKey,
            alsoActivateForText: false,
          });
        }
        if (!abort.signal.aborted) {
          setOpenAIDirectBaseDraft(null);
          setOpenAIDirectWsDraft(null);
          setOpenAIDirectModelDraft(null);
          setOpenAIDirectKey('');
          setOpenAIStatus({
            ok: true,
            message: needsSave
              ? `OpenAI Realtime（${cleanModel}）已连通并设为当前语音服务。`
              : `OpenAI Realtime（${cleanModel}）连接正常。`,
          });
        }
        return;
      }

      const brokerUrl = openAIBrokerUrl.trim();
      const issue = openAIRealtimeBrokerAddressIssue(brokerUrl);
      if (issue) {
        setOpenAIStatus({ ok: false, message: issue });
        return;
      }
      const enteredAccessCode = openAIAccessCode.trim();
      const accessCode = enteredAccessCode || (canReuseOpenAIAccessCode && openAIEndpoint
        ? await getAppRuntime().secretStore.getApiKey(openAIEndpoint.id)
        : null);
      if (abort.signal.aborted) return;
      if (!accessCode) {
        setOpenAIStatus({ ok: false, message: '请输入自建服务的访问码。' });
        return;
      }
      try {
        const fetchImpl = Platform.OS !== 'web' ? (await import('expo/fetch')).fetch : undefined;
        await checkOpenAIRealtimeConnection({
          brokerUrl,
          accessCode,
          ...(fetchImpl ? { fetchImpl } : {}),
          signal: abort.signal,
        });
      } catch (error) {
        if (!abort.signal.aborted) {
          setOpenAIStatus({ ok: false, message: error instanceof Error ? error.message : 'OpenAI 连接检查失败。' });
        }
        return;
      }
      if (abort.signal.aborted) return;
      const live = useAppStore.getState().voiceEndpoint;
      if (live?.id !== voiceEndpoint?.id || live?.updatedAt !== voiceEndpoint?.updatedAt) {
        setOpenAIStatus({ ok: false, message: '语音服务已更新，请确认配置后重试。' });
        return;
      }
      if (enteredAccessCode || !openAIEndpoint || openAIEndpointIsDirect) {
        setSavingVoice(true);
        await saveVoiceEndpoint({
          id: openAIEndpoint?.id,
          providerId: OPENAI_REALTIME_PROVIDER_ID,
          name: 'OpenAI Realtime',
          baseUrl: new URL(brokerUrl).origin,
          model: OPENAI_REALTIME_MODEL,
          requiresApiKey: true,
          capabilities: [OPENAI_REALTIME_TRANSPORT],
          targetChannel: OPENAI_REALTIME_TRANSPORT,
          apiKey: accessCode,
          alsoActivateForText: false,
        });
      }
      if (!abort.signal.aborted) {
        setOpenAIBrokerDraft(null);
        setOpenAIAccessCode('');
        setOpenAIStatus({
          ok: true,
          message:
            enteredAccessCode || !openAIEndpoint || openAIEndpointIsDirect
              ? 'OpenAI 凭证服务已连接并设为当前语音服务。'
              : 'OpenAI 连接正常。',
        });
      }
    } catch (err) {
      if (!abort.signal.aborted) {
        setOpenAIStatus({
          ok: false,
          message:
            err instanceof Error && err.message.trim()
              ? err.message
              : '未能完成 OpenAI 设置，请检查配置后重试。',
        });
      }
    } finally {
      if (probeRef.current === abort) {
        probeRef.current = null;
        setChecking(false);
        setSavingVoice(false);
      }
    }
  };

  const probeConnection = async () => {
    if (probeRef.current || !voiceEndpoint || !googleReady) return;
    const abort = probeRef.current = new AbortController();
    setChecking(true);
    try {
      const key = await getAppRuntime().secretStore.getApiKey(voiceEndpoint.id);
      if (!key || abort.signal.aborted) return;
      await checkLiveConnection(key, abort.signal, voicePreferences.geminiVoiceName, voiceEndpoint.model);
      if (!abort.signal.aborted) showToast('Google 语音连接正常', 'success');
    } catch {
      if (!abort.signal.aborted) showToast('连接失败，请检查网络、密钥与模型权限。', 'error');
    } finally {
      if (probeRef.current === abort) {
        probeRef.current = null;
        setChecking(false);
      }
    }
  };

  const probeOpenAIConnection = async () => {
    if (probeRef.current || !openAIEndpoint || !openAIReady) return;
    const abort = (probeRef.current = new AbortController());
    setChecking(true);
    try {
      const secret = await getAppRuntime().secretStore.getApiKey(openAIEndpoint.id);
      if (!secret || abort.signal.aborted) return;
      const fetchImpl = Platform.OS !== 'web' ? (await import('expo/fetch')).fetch : undefined;
      if (openAIEndpointIsDirect) {
        await checkOpenAIRealtimeConnection({
          direct: true,
          baseUrl: openAIEndpoint.baseUrl.trim() || OPENAI_OFFICIAL_BASE_URL,
          wsBaseUrl: openAIEndpoint.wsBaseUrl?.trim() || undefined,
          model: openAIEndpoint.model.trim() || OPENAI_REALTIME_MODEL,
          apiKey: secret,
          voice: voicePreferences.openAIRealtimeVoiceId ?? undefined,
          ...(fetchImpl ? { fetchImpl } : {}),
          signal: abort.signal,
        });
      } else {
        await checkOpenAIRealtimeConnection({
          brokerUrl: openAIEndpoint.baseUrl.trim(),
          accessCode: secret,
          ...(fetchImpl ? { fetchImpl } : {}),
          signal: abort.signal,
        });
      }
      if (!abort.signal.aborted) showToast('OpenAI 语音连接正常', 'success');
    } catch (error) {
      if (!abort.signal.aborted) {
        showToast(
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : 'OpenAI 连接失败，请检查网络、密钥与模型权限。',
          'error'
        );
      }
    } finally {
      if (probeRef.current === abort) {
        probeRef.current = null;
        setChecking(false);
      }
    }
  };

  const openVoiceQuickModelPicker = () => {
    if (!configured || !voiceEndpoint) {
      showToast('请先连接 Google 语音或填写语音密钥。', 'warning');
      return;
    }
    setModelPickerTarget('voice_quick');
  };

  const openVoiceFormModelPicker = () => {
    const cleanUrl = voiceBaseUrl.trim();
    if (!cleanUrl) {
      showToast('请先填写 Gemini Live Base URL。', 'warning');
      return;
    }
    if (voiceDestination.issue) {
      showToast(voiceDestination.issue, 'warning');
      return;
    }
    if (!canReuseVoiceHostKey && !voiceApiKeyDraft.trim()) {
      showToast('请先填写语音 API 密钥后再获取可用模型。', 'warning');
      return;
    }
    setModelPickerTarget('voice_form');
  };

  const openOpenAIDirectModelPicker = () => {
    const cleanBase = openAIDirectBaseUrl.trim() || OPENAI_OFFICIAL_BASE_URL;
    const cleanWs = openAIDirectWsUrl.trim();
    const issue = openAIRealtimeDirectAddressIssue(cleanBase, cleanWs || undefined);
    if (issue) {
      showToast(issue, 'warning');
      return;
    }
    if (!canReuseOpenAIDirectKey && !openAIDirectKey.trim()) {
      showToast('请先填写 OpenAI API 密钥后再获取可用模型。', 'warning');
      return;
    }
    setModelPickerTarget('openai_direct_form');
  };

  const openTextFormModelPicker = () => {
    const cleanUrl = baseUrl.trim();
    const draftKey = apiKeyDraft.trim();
    const issue = serviceAddressIssue(
      cleanUrl,
      'text',
      requiresApiKey || Boolean(draftKey) || canReuseTextHostKey
    );
    if (issue) {
      showToast(issue, 'warning');
      return;
    }
    if (requiresApiKey && !canReuseTextHostKey && !draftKey) {
      showToast('请先填写该服务的 API 密钥后再获取可用模型。', 'warning');
      return;
    }
    setModelPickerTarget('text_form');
  };

  const modelPickerCanApplyDirectly =
    modelPickerTarget === 'voice_quick'
      ? Boolean(voiceEndpoint)
      : modelPickerTarget === 'voice_form'
        ? Boolean(canReuseVoiceHostKey && voiceEndpoint)
        : modelPickerTarget === 'openai_direct_form'
          ? Boolean(canReuseOpenAIDirectKey && openAIEndpoint)
          : modelPickerTarget === 'text_form'
            ? Boolean(canReuseTextHostKey && activeEndpoint)
            : false;

  const modelPickerHost = useMemo(() => {
    const rawUrl =
      modelPickerTarget === 'voice_quick'
        ? voiceEndpoint?.baseUrl ?? ''
        : modelPickerTarget === 'voice_form'
          ? voiceBaseUrl
          : modelPickerTarget === 'openai_direct_form'
            ? openAIDirectBaseUrl
            : modelPickerTarget === 'text_form'
              ? baseUrl
              : '';
    try {
      return rawUrl.trim() ? new URL(rawUrl.trim()).host : '';
    } catch {
      return '';
    }
  }, [modelPickerTarget, voiceEndpoint?.baseUrl, voiceBaseUrl, openAIDirectBaseUrl, baseUrl]);

  const loadModelsForPicker = (signal: AbortSignal) => {
    if (modelPickerTarget === 'voice_quick' && voiceEndpoint) {
      return listAvailableModels({
        channel: 'voice',
        endpointId: voiceEndpoint.id,
        providerId: voiceEndpoint.providerId,
        baseUrl: voiceEndpoint.baseUrl,
        wsBaseUrl: voiceEndpoint.wsBaseUrl ?? '',
        requiresApiKey: voiceEndpoint.requiresApiKey,
        signal,
      });
    }
    if (modelPickerTarget === 'openai_direct_form') {
      const draftKey = openAIDirectKey.trim();
      return listAvailableModels({
        channel: 'voice',
        providerId: OPENAI_REALTIME_PROVIDER_ID,
        baseUrl: openAIDirectBaseUrl.trim() || OPENAI_OFFICIAL_BASE_URL,
        wsBaseUrl: openAIDirectWsUrl.trim(),
        requiresApiKey: true,
        ...(canReuseOpenAIDirectKey && openAIEndpoint && !draftKey
          ? { endpointId: openAIEndpoint.id }
          : { apiKey: draftKey || null }),
        signal,
      });
    }
    if (modelPickerTarget === 'voice_form') {
      const draftKey = voiceApiKeyDraft.trim();
      return listAvailableModels({
        channel: 'voice',
        providerId: voiceProviderId || GEMINI_LIVE_TEMPLATE.id,
        baseUrl: voiceBaseUrl.trim(),
        wsBaseUrl: voiceWsBaseUrl.trim(),
        requiresApiKey: true,
        ...(canReuseVoiceHostKey && voiceEndpoint && !draftKey
          ? { endpointId: voiceEndpoint.id }
          : { apiKey: draftKey || null }),
        signal,
      });
    }
    const draftKey = apiKeyDraft.trim();
    return listAvailableModels({
      channel: 'text',
      providerId,
      baseUrl: baseUrl.trim(),
      requiresApiKey,
      ...(canReuseTextHostKey && activeEndpoint && !draftKey
        ? { endpointId: activeEndpoint.id }
        : { apiKey: draftKey || null }),
      signal,
    });
  };

  const applyPickedModel = async (pickedModelId: string) => {
    if (modelPickerTarget === 'voice_quick' && voiceEndpoint) {
      await switchEndpointModel({
        endpointId: voiceEndpoint.id,
        channel: 'voice',
        model: pickedModelId,
      });
      setVoiceModelName(pickedModelId);
      return;
    }
    if (modelPickerTarget === 'openai_direct_form') {
      if (canReuseOpenAIDirectKey && openAIEndpoint) {
        await switchEndpointModel({
          endpointId: openAIEndpoint.id,
          channel: 'voice',
          model: pickedModelId,
        });
        setOpenAIDirectModelDraft(pickedModelId);
        return;
      }
      setOpenAIDirectModelDraft(pickedModelId);
      showToast(`已填入 OpenAI 模型 ${pickedModelId}，点击「验证并启用 OpenAI」后生效`, 'info');
      return;
    }
    if (modelPickerTarget === 'voice_form') {
      if (canReuseVoiceHostKey && voiceEndpoint) {
        await switchEndpointModel({
          endpointId: voiceEndpoint.id,
          channel: 'voice',
          model: pickedModelId,
        });
        setVoiceModelName(pickedModelId);
        return;
      }
      setVoiceModelName(pickedModelId);
      showToast(`已填入语音模型 ${pickedModelId}，点击「保存语音设置」后生效`, 'info');
      return;
    }
    if (modelPickerTarget === 'text_form') {
      clearConnectionTestStatus();
      if (canReuseTextHostKey && activeEndpoint) {
        await switchEndpointModel({
          endpointId: activeEndpoint.id,
          channel: 'text',
          model: pickedModelId,
        });
        setModelName(pickedModelId);
        return;
      }
      setModelName(pickedModelId);
      showToast(`已填入文字模型 ${pickedModelId}，点击「验证并保存」或「仅保存」后生效`, 'info');
    }
  };

  const handleSaveVoiceOnly = async () => {
    const cleanUrl = voiceBaseUrl.trim();
    const cleanWs = voiceWsBaseUrl.trim();
    const cleanModel = voiceModelName.trim();
    if (!cleanUrl || !cleanModel) {
      showToast('请填写完整的实时语音 Base URL 与模型名称', 'warning');
      return;
    }

    if (voiceDestination.issue) {
      showToast(voiceDestination.issue, 'warning');
      return;
    }
    if ((!isEditingSavedVoiceEndpoint || !hasVoiceApiKey) && !voiceApiKeyDraft.trim()) {
      showToast('新地址或新模型需要重新填写密钥。', 'warning');
      return;
    }
    setSavingVoice(true);
    try {
      await saveVoiceEndpoint({
        id: !openAIEndpoint && voiceEndpoint?.id !== activeEndpoint?.id ? voiceEndpoint?.id : undefined,
        targetChannel: 'gemini_live',
        providerId: voiceProviderId || GEMINI_LIVE_TEMPLATE.id,
        name: voiceEndpointName.trim() || GEMINI_LIVE_TEMPLATE.name,
        baseUrl: cleanUrl,
        wsBaseUrl: cleanWs,
        model: cleanModel,
        requiresApiKey: true,
        capabilities: ['text', 'gemini_live', 'turn_audio'],
        alsoActivateForText: false,
        ...(voiceApiKeyDraft.trim().length > 0
          ? { apiKey: voiceApiKeyDraft.trim() }
          : {}),
      });
      setVoiceApiKeyDraft('');
    } catch {
      // Store already shows error toast
    } finally {
      setSavingVoice(false);
    }
  };

  const handleDeleteVoice = async () => {
    if (!voiceEndpoint || removingVoice) return;
    setRemovingVoice(true);
    try {
      await deleteVoiceEndpoint(voiceEndpoint.id);
      setVoiceProviderChoice(null);
      setOpenAIConnModeChoice(null);
      setOpenAIDirectBaseDraft(null);
      setOpenAIDirectWsDraft(null);
      setOpenAIDirectModelDraft(null);
      setOpenAIDirectKey('');
      setShowOpenAIDirectKey(false);
      setOpenAIBrokerDraft(null);
      setOpenAIAccessCode('');
      setOpenAIStatus(null);
      setVoiceApiKeyDraft('');
      setVoiceProviderId(GEMINI_LIVE_TEMPLATE.id);
      setVoiceEndpointName(GEMINI_LIVE_TEMPLATE.name);
      setVoiceBaseUrl(GEMINI_LIVE_TEMPLATE.baseUrl);
      setVoiceWsBaseUrl(GEMINI_LIVE_TEMPLATE.wsBaseUrl ?? '');
      setVoiceModelName(GEMINI_LIVE_TEMPLATE.voiceModel ?? GEMINI_LIVE_TEMPLATE.model);
    } finally {
      setRemovingVoice(false);
    }
  };

  const handleToggleAllowUserNote = (nextValue: boolean) => {
    void saveVoicePreferences({ allowUserNoteInVoiceTools: nextValue });
  };

  // ---- 板块 2：声音与朗读入口摘要（完整配置已独立至 /speech-settings） ----
  const selectedGeminiVoiceName =
    voicePreferences.geminiVoiceName ?? DEFAULT_GEMINI_LIVE_VOICE;
  const selectedCustomLiveVoiceId =
    voicePreferences.geminiLiveVoiceId?.trim() || null;
  const selectedOpenAIVoiceOption = getOpenAIRealtimeVoiceOption(voicePreferences.openAIRealtimeVoiceId);
  const selectedOpenAIVoiceLabel = getOpenAIRealtimeVoiceLabel(voicePreferences.openAIRealtimeVoiceId);
  const autoMatchRoleVoice = voicePreferences.autoMatchRoleVoice === true;
  const autoSpeakReplies = voicePreferences.autoSpeakReplies !== false;
  const selectedTtsRate = normalizeTtsRate(voicePreferences.ttsRate);
  const voiceStageMeta = useMemo(() => {
    const rateLabel =
      selectedTtsRate === 1
        ? '1.0× 自然语速'
        : selectedTtsRate <= 0.86
          ? '0.85× 舒缓语速'
          : selectedTtsRate >= 1.28
            ? '1.3× 高效语速'
            : selectedTtsRate >= 1.12
              ? '1.15× 明快语速'
              : `${Number(selectedTtsRate.toFixed(2))}× 语速`;
    const activeVoiceTitle = openAIEndpoint
      ? `${selectedOpenAIVoiceLabel} · ${selectedOpenAIVoiceOption.tone}`
      : selectedCustomLiveVoiceId
        ? `${selectedCustomLiveVoiceId} · ${getVoicePaletteEntry(selectedCustomLiveVoiceId)[0]}`
        : `${selectedGeminiVoiceName} · ${
            GEMINI_LIVE_VOICE_OPTIONS.find((voice) => voice.id === selectedGeminiVoiceName)?.label ??
            '默认音色'
          }`;
    const detailParts = [
      rateLabel,
      autoMatchRoleVoice ? '自动匹配角色' : '固定音色',
    ];
    if (!autoSpeakReplies) {
      detailParts.push('已静音');
    }
    const detailLine = detailParts.join(' · ');
    return {
      title: activeVoiceTitle,
      detail: detailLine,
      summary: `${activeVoiceTitle}，${detailLine}`,
    };
  }, [
    selectedCustomLiveVoiceId,
    selectedGeminiVoiceName,
    selectedOpenAIVoiceLabel,
    selectedOpenAIVoiceOption.tone,
    selectedTtsRate,
    openAIEndpoint,
    autoMatchRoleVoice,
    autoSpeakReplies,
  ]);

  // ---- 板块 3：私有在线书源交互 ----

  const handleSelectBookSourceForEdit = (source: BookSourceSummary) => {
    clearBookSourceTestStatus();
    setExpandedSourceMenuId(null);
    setSourceMediaTab(resolveSourceMediaKind(source));
    setEditingBookSourceId(source.id);
    setBookSourceName(source.name);
    setBookSourceUrl(source.catalogUrl);
    setBookSourceAuthType(source.authType);
    setBookSourceUsername(source.username ?? '');
    setBookSourceSecretDraft('');
    setShowBookSourceSecret(false);
    setCustomSourceFormOpen(true);
  };

  const handleStartNewBookSource = (kind = sourceMediaTab) => {
    clearBookSourceTestStatus();
    setEditingBookSourceId(null);
    setBookSourceName('');
    setBookSourceUrl('');
    setBookSourceAuthType(kind === 'video' ? 'none' : 'bearer');
    setBookSourceUsername('');
    setBookSourceSecretDraft('');
    setShowBookSourceSecret(false);
  };

  const handleQuickAddCuratedPreset = async (preset: CuratedSourcePreset) => {
    if (addingPresetId || savingBookSource) return;
    setSourceMarketError(null);
    if (preset.adapterStatus !== 'ready' || isUnavailableCuratedSource(preset)) return;

    const catalogKey = getSourceCatalogKey(preset);
    const existingSame = bookSources.find((source) => getSourceCatalogKey(source) === catalogKey);
    if (existingSame?.enabled) {
      if (getVideoSourceAccess(existingSame).canBrowse) {
        setSourceMarketOpen(false);
        router.push({ pathname: '/video', params: { sourceId: existingSame.id } } as Href);
      } else if (resolveSourceMediaKind(existingSame) !== 'video') {
        await handleActivateBookSource(existingSame);
      } else {
        showToast(`影视源「${preset.name}」已在你的收藏列表中`, 'info');
      }
      return;
    }

    setAddingPresetId(preset.id);
    let newReadingSourceId: string | undefined;
    try {
      if (preset.mediaKind === 'video' || preset.mediaKind === 'drama') {
        if (existingSame && !getVideoSourceAccess(existingSame).canBrowse) {
          throw new Error('已有同地址的来源配置，请检查认证方式。');
        }
        const { items } = await fetchVideoSourceCatalog({
          catalogUrl: preset.catalogUrl,
          page: 1,
          adultSource: preset.adult,
        });
        if (!hasPlayableVideoItems(items)) {
          throw new Error(preset.mediaKind === 'drama' ? '该短剧源暂时没有返回可播放的剧集，请稍后重试或换源。' : '该片源暂时没有返回可播放的节目，请稍后重试或换源。');
        }
        const saved = await saveBookSource({
          ...(existingSame ? { id: existingSame.id } : {}),
          name: existingSame?.name ?? preset.name,
          catalogUrl: preset.catalogUrl,
          mediaKind: preset.mediaKind,
          authType: preset.authType,
          enabled: true,
        });
        if (!saved) throw new Error(useAppStore.getState().bookSourceError || '无法保存来源。');
        showToast(
          preset.mediaKind === 'drama'
            ? `已添加短剧源「${saved.name}」，可在短剧页浏览`
            : `已添加影视源「${saved.name}」，可在影视页浏览`,
          'success'
        );
        return;
      }
      const saved = existingSame ?? await saveBookSource({
        name: preset.name,
        catalogUrl: preset.catalogUrl,
        mediaKind: preset.mediaKind,
        authType: preset.authType,
        enabled: false,
      });
      if (!saved) throw new Error(useAppStore.getState().bookSourceError || '无法保存来源。');
      if (!existingSame) newReadingSourceId = saved.id;
      const catalog = await loadBookSourceCatalog(saved.id, { forceRefresh: true });
      if (!catalog) {
        throw new Error(useAppStore.getState().bookSourceCatalogStatusById[saved.id]?.error || '暂时无法加载该来源。');
      }
      if (catalog.books.length === 0) {
        throw new Error('该来源暂时没有返回目录，可以稍后重试或换源。');
      }
      await handleActivateBookSource(saved);
    } catch (error) {
      if (newReadingSourceId) await deleteBookSource(newReadingSourceId);
      setSourceMarketError({ preset, message: error instanceof Error ? error.message : '暂时无法加载该来源，请稍后重试。' });
    } finally {
      setAddingPresetId(null);
    }
  };

  const handleBatchAddMarketPresets = async (presets: readonly CuratedSourcePreset[]) => {
    if (addingPresetId || savingBookSource || batchAddingMarket || presets.length === 0) return;
    setSourceMarketError(null);
    setBatchAddingMarket({ done: 0, total: presets.length });
    let added = 0;
    let failed = 0;
    let firstAddedId: string | null = null;
    try {
      for (let i = 0; i < presets.length; i += 1) {
        const preset = presets[i]!;
        try {
          if (preset.adapterStatus !== 'ready' || isUnavailableCuratedSource(preset)) {
            setBatchAddingMarket({ done: i + 1, total: presets.length });
            continue;
          }
          const catalogKey = getSourceCatalogKey(preset);
          const latestSources = useAppStore.getState().bookSources;
          const existing = latestSources.find((s) => getSourceCatalogKey(s) === catalogKey);
          if (existing?.enabled) {
            setBatchAddingMarket({ done: i + 1, total: presets.length });
            continue;
          }
          if (
            (preset.mediaKind === 'video' || preset.mediaKind === 'drama') &&
            existing &&
            !getVideoSourceAccess(existing).canBrowse
          ) {
            failed += 1;
            setBatchAddingMarket({ done: i + 1, total: presets.length });
            continue;
          }
          const saved = await saveBookSource({
            ...(existing ? { id: existing.id } : {}),
            name: existing?.name ?? preset.name,
            catalogUrl: preset.catalogUrl,
            authType: preset.authType,
            ...(existing?.username ? { username: existing.username } : {}),
            mediaKind: preset.mediaKind,
            enabled: true,
          });
          if (!saved) {
            failed += 1;
          } else {
            added += 1;
            if (!firstAddedId && preset.mediaKind !== 'video' && preset.mediaKind !== 'drama') {
              firstAddedId = saved.id;
            }
          }
        } catch {
          failed += 1;
        }
        setBatchAddingMarket({ done: i + 1, total: presets.length });
      }
      if (firstAddedId && !activeBookSourceId) {
        selectBookSource(firstAddedId);
      }
      if (added > 0) {
        showToast(
          failed > 0 ? `已一键加入 ${added} 个源（${failed} 个保存失败）` : `已一键加入 ${added} 个源`,
          failed > 0 ? 'warning' : 'success'
        );
      } else if (failed > 0) {
        showToast('批量加入失败，请稍后重试。', 'error');
      }
    } finally {
      setBatchAddingMarket(null);
    }
  };

  const handleActivateBookSource = async (source: BookSourceSummary) => {
    if (isUnavailableCuratedSource(source)) return;
    clearBookSourceTestStatus();
    if (!source.enabled) {
      const saved = await saveBookSource({
        id: source.id,
        name: source.name,
        catalogUrl: source.catalogUrl,
        authType: source.authType,
        ...(source.authType === 'basic' && source.username
          ? { username: source.username }
          : {}),
        enabled: true,
      });
      if (!saved) return;
    }
    selectBookSource(source.id);
    setExpandedSourceMenuId(null);
    setHeroPulseSeq((prev) => prev + 1);
    if (!reduceMotion) {
      heroSwapScale.stopAnimation();
      heroSwapScale.setValue(0.968);
      Animated.spring(heroSwapScale, {
        toValue: 1,
        damping: 15,
        stiffness: 290,
        mass: 0.72,
        useNativeDriver,
      }).start();
    }
    showToast(`已设为当前启用书源：「${source.name}」`, 'success');
  };

  const handleTestBookSource = async () => {
    const cleanUrl = bookSourceUrl.trim();
    if (!cleanUrl) {
      showToast('请先填写书源目录地址（catalog.json 或 OPDS URL）', 'warning');
      return;
    }

    clearBookSourceTestStatus();
    const test = bookProbe.current = new AbortController();
    setTestingBookSource(true);
    try {
      const cleanUsername =
        bookSourceAuthType === 'basic'
          ? bookSourceUsername.trim() || undefined
          : undefined;
      const cleanSecret =
        bookSourceAuthType !== 'none' && bookSourceSecretDraft.trim().length > 0
          ? bookSourceSecretDraft.trim()
          : undefined;

      await testBookSourceConnection({
        signal: test.signal,
        ...(editingBookSource ? { sourceId: editingBookSource.id } : {}),
        catalogUrl: cleanUrl,
        authType: bookSourceAuthType,
        ...(cleanUsername !== undefined ? { username: cleanUsername } : {}),
        ...(cleanSecret !== undefined ? { secret: cleanSecret } : {}),
      });

      if (!test.signal.aborted && bookProbe.current === test) {
        setTestedBookSource(true);
        setDismissedBookSourceError(null);
      }
    } finally {
      if (bookProbe.current === test) {
        bookProbe.current = null;
        setTestingBookSource(false);
      }
    }
  };

  const handleSaveBookSource = async () => {
    const cleanName = bookSourceName.trim();
    const cleanUrl = bookSourceUrl.trim();
    const mediaKind = editingBookSource ? resolveSourceMediaKind(editingBookSource) : sourceMediaTab;
    if (!cleanName) {
      showToast('请填写来源名称', 'warning');
      return;
    }
    if (!cleanUrl) {
      showToast('请填写来源目录地址', 'warning');
      return;
    }

    clearBookSourceTestStatus();
    setSavingBookSource(true);
    try {
      const cleanUsername =
        bookSourceAuthType === 'basic'
          ? bookSourceUsername.trim() || undefined
          : undefined;
      const cleanSecret =
        bookSourceAuthType !== 'none' && bookSourceSecretDraft.trim().length > 0
          ? bookSourceSecretDraft.trim()
          : undefined;

      const saved = await saveBookSource({
        ...(editingBookSource ? { id: editingBookSource.id } : {}),
        name: cleanName,
        catalogUrl: cleanUrl,
        mediaKind,
        authType: bookSourceAuthType,
        ...(cleanUsername !== undefined ? { username: cleanUsername } : {}),
        ...(cleanSecret !== undefined ? { secret: cleanSecret } : {}),
        enabled: editingBookSource?.enabled ?? (
          mediaKind !== 'video' || getVideoSourceAccess({ catalogUrl: cleanUrl, authType: bookSourceAuthType, mediaKind }).canBrowse
        ),
      });

      if (saved) {
        // 保存后立即清空表单中的明文密钥，保护本机隐私
        setBookSourceSecretDraft('');
        setShowBookSourceSecret(false);
        setEditingBookSourceId(saved.id);
        setBookSourceName(saved.name);
        setBookSourceUrl(saved.catalogUrl);
        setBookSourceAuthType(saved.authType);
        setBookSourceUsername(saved.username ?? '');
        setTestedBookSource(false);
        setDismissedBookSourceError(null);
      } else {
        setDismissedBookSourceError(null);
      }
    } finally {
      setSavingBookSource(false);
    }
  };

  const handleClearBookSourceSecret = async () => {
    if (!editingBookSource || clearingBookSourceSecret) return;
    clearBookSourceTestStatus();
    setBookSourceSecretDraft('');
    setShowBookSourceSecret(false);
    setClearingBookSourceSecret(true);
    try {
      const saved = await saveBookSource({
        id: editingBookSource.id,
        name: editingBookSource.name,
        catalogUrl: editingBookSource.catalogUrl,
        authType: editingBookSource.authType,
        ...(editingBookSource.authType === 'basic' && editingBookSource.username
          ? { username: editingBookSource.username }
          : {}),
        enabled: editingBookSource.enabled,
        clearSecret: true,
      });
      if (saved) {
        showToast(`已清除「${saved.name}」的本机访问密钥`, 'info');
      }
    } finally {
      setClearingBookSourceSecret(false);
    }
  };

  const handleConfirmDeleteBookSource = async () => {
    if (!deleteTargetBookSource || deletingBookSource) return;
    const target = deleteTargetBookSource;
    setDeletingBookSource(true);
    try {
      const ok = await deleteBookSource(target.id);
      if (ok) {
        setDeleteTargetBookSource(null);
        setExpandedSourceMenuId(null);
        if (editingBookSourceId === target.id) {
          handleStartNewBookSource();
        } else {
          clearBookSourceTestStatus();
        }
      }
    } finally {
      setDeletingBookSource(false);
    }
  };

  const handleRefreshBookSourceCatalog = async (source: BookSourceSummary) => {
    if (refreshingSourceId || bookSourceLoading) return;
    setRefreshingSourceId(source.id);
    try {
      const catalog = await loadBookSourceCatalog(source.id, {
        forceRefresh: true,
      });
      if (catalog) {
        const coversIndex =
          useAppStore.getState().bookSourceCoversBySourceId[source.id] ?? null;
        let coverCount = 0;
        for (const book of catalog.books) {
          if (getCoverUriForCatalogBook(source.id, book)) {
            coverCount += 1;
          }
        }
        if (coverCount === 0 && coversIndex?.covers) {
          coverCount = Object.keys(coversIndex.covers).length;
        }
        showToast(
          coverCount > 0
            ? `已刷新「${source.name}」：${catalog.books.length} 本书，已匹配 ${coverCount} 张封面`
            : `已刷新「${source.name}」：共 ${catalog.books.length} 本书`,
          'success'
        );
      }
    } finally {
      setRefreshingSourceId(null);
    }
  };

  const handleOpenOnlineLibrary = () => {
    router.dismissTo('/(tabs)/store' as Href);
  };

  const handleOpenExport = async () => {
    if (writingBackup || exporting) return;
    setExportResult(null);
    setExportOpen(true);
    setExporting(true);
    try {
      const res = await exportBackup({ omitAudio: !includeRecordings, omitComicAssets });
      setExportResult(res);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '生成备份失败，请重试',
        'error'
      );
    } finally {
      setExporting(false);
    }
  };

  const handleCopyExportJson = async () => {
    if (!exportResult) return;
    try {
      const nav = (
        globalThis as {
          navigator?: {
            clipboard?: { writeText?: (text: string) => Promise<void> };
          };
        }
      ).navigator;
      if (nav?.clipboard?.writeText) {
        await nav.clipboard.writeText(exportResult.json);
        showToast('备份已复制，请妥善保管', 'success');
      } else {
        showToast('剪贴板不可用，请下载备份文件', 'info');
      }
    } catch {
      showToast('复制失败，请下载备份文件', 'warning');
    }
  };

  const handleDownloadExportJson = async () => {
    if (!exportResult || writingBackup) return;
    setWritingBackup(true);
    try {
      if (Platform.OS === 'web') {
        const blob = new Blob([exportResult.json], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        try {
          anchor.href = url;
          anchor.download = backupFileName(new Date(), !includeRecordings);
          document.body.appendChild(anchor);
          anchor.click();
        } finally {
          anchor.remove();
          setTimeout(() => URL.revokeObjectURL(url), 3000);
        }
        showToast('已请求下载，请在浏览器下载列表查看', 'info');
      } else {
        const name = await saveMobileBackup(exportResult.json, undefined, !includeRecordings);
        if (!name) return;
        setExportOpen(false);
        setExportResult(null);
        showToast(omitComicAssets ? '备份已保存，不含本机漫画页图' :
          includeRecordings ? '完整备份已保存' : '轻量备份已保存，不含录音', 'success');
      }
    } catch {
      showToast(Platform.OS === 'web' ? '下载失败，请检查浏览器权限或使用一键复制' :
        '保存失败，请检查剩余空间和文件夹权限。', 'error');
    } finally {
      setWritingBackup(false);
    }
  };

  const handleValidateImport = (overrideRawText?: string) => {
    const candidate =
      typeof overrideRawText === 'string'
        ? overrideRawText
        : importRawJsonRef.current;
    const trimmed = candidate.trim();
    if (!trimmed) {
      setImportPreview(null);
      setImportError('请先选择 .json 备份文件，或粘贴导出的 JSON 备份正文。');
      setImportIssues([]);
      return;
    }
    // 仅在点击「校验并预览恢复」或导入本地文件时一次性解析（不在 onChangeText 同步重解析）
    const check = previewBackup(trimmed);
    if (!check.ok) {
      setImportPreview(null);
      setImportError(check.message);
      setImportIssues([...check.issues]);
      return;
    }
    setImportError(null);
    setImportIssues([]);
    setImportPreview(buildBackupPreviewFromSnapshot(check.snapshot, summarizeValidatedBackup(check.snapshot)));
  };

  const closeImport = () => {
    if (importing || pickingImportFile) return;
    importRawJsonRef.current = '';
    setImportSelectedFileMeta(null);
    setImportPreview(null);
    setImportOpen(false);
  };

  const handlePickBackupJsonFile = async () => {
    if (pickingImportFile || importing) return;
    setPickingImportFile(true);
    setImportError(null);
    setImportIssues([]);
    try {
      const picked = await pickLocalBackupJsonFile();
      if (picked.status === 'cancelled') return;
      if (picked.status === 'error') {
        setImportError(picked.message);
        showToast(picked.message, 'warning');
        return;
      }
      importRawJsonRef.current = picked.text;
      setImportSelectedFileMeta({
        fileName: picked.fileName,
        sizeBytes: picked.sizeBytes,
      });
      // 文件读入后直接校验并进入预览确认页，不将 50 万+ 字符塞入 TextInput 防卡顿
      handleValidateImport(picked.text);
    } finally {
      setPickingImportFile(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;
    const rawPayload = importRawJsonRef.current;
    setImporting(true);
    try {
      const before = useAppStore.getState();
      const res = await importBackup(rawPayload);
      if (!res.ok) {
        setImportPreview(null);
        setImportError(res.message);
        setImportIssues([...res.issues]);
        return;
      }
      setImportOpen(false);
      importRawJsonRef.current = '';
      setImportInputKey((k) => k + 1);
      setImportSelectedFileMeta(null);
      setImportPreview(null);
      setImportError(null);
      setImportIssues([]);
      const restored = useAppStore.getState();
      const icon = iconFor(restored.uiPreset, restored.uiIcon);
      if (icon !== iconFor(before.uiPreset, before.uiIcon)) {
        const status = await applyLauncherIcon(icon);
        if (status === 'failed') showToast('备份已恢复，桌面图标可在「风格与图标」中重新应用。', 'warning');
      }
    } catch (err) {
      setImportPreview(null);
      setImportError(
        err instanceof Error ? err.message : '导入恢复失败，原库数据未改动'
      );
      setImportIssues([]);
    } finally {
      setImporting(false);
    }
  };

  const currentEndpointSignature = buildEndpointTestSignature({
    providerId,
    endpointName,
    baseUrl,
    modelName,
    requiresApiKey,
  });

  const visibleConnectionTestResult =
    connectionTestResult &&
    testedEndpointSignature === currentEndpointSignature &&
    (!connectionTestResult.ok || apiKeyDraft.trim().length === 0)
      ? connectionTestResult
      : null;

  const visibleBookSourceTestResult =
    bookSourceTestResult &&
    testedBookSource
      ? bookSourceTestResult
      : null;

  const bookSourceTestBannerText = visibleBookSourceTestResult
    ? visibleBookSourceTestResult.ok
      ? sourceMediaTab === 'comic'
        ? `已连接${visibleBookSourceTestResult.sourceName ? `「${visibleBookSourceTestResult.sourceName}」` : '漫画源'} · ${visibleBookSourceTestResult.latencyMs}ms`
        : visibleBookSourceTestResult.sourceName &&
          typeof visibleBookSourceTestResult.bookCount === 'number' &&
          typeof visibleBookSourceTestResult.categoryCount === 'number'
          ? `连接成功：已读取「${visibleBookSourceTestResult.sourceName}」，共 ${visibleBookSourceTestResult.bookCount} 本书（${visibleBookSourceTestResult.categoryCount} 个分类）· ${visibleBookSourceTestResult.latencyMs}ms`
          : `${visibleBookSourceTestResult.message} · ${visibleBookSourceTestResult.latencyMs}ms`
      : `连接失败（${visibleBookSourceTestResult.latencyMs}ms）：${visibleBookSourceTestResult.message}`
    : null;

  const visibleBookSourceError =
    bookSourceError &&
    bookSourceError !== dismissedBookSourceError &&
    !(
      visibleBookSourceTestResult &&
      !visibleBookSourceTestResult.ok &&
      visibleBookSourceTestResult.message === bookSourceError
    )
      ? bookSourceError
      : null;

  const allowUserNoteInVoiceTools =
    voicePreferences.allowUserNoteInVoiceTools === true;

  const losesClips = importPreview !== null &&
    importPreview.embeddedAudioCount < currentBackupAudioCounts.embeddedAudioCount;
  const currentReadingStats = useMemo<BackupReadingCounts>(() => {
    const entries = Object.values(readingProgressByBook);
    const bookmarks = entries.reduce(
      (sum, entry) => sum + (entry.bookmarkedCardIds?.length ?? 0),
      0
    );
    return {
      books: entries.length,
      bookmarks,
      notes: readingNotes.length,
      favorites: favoriteReplies.length,
    };
  }, [readingProgressByBook, readingNotes.length, favoriteReplies.length]);

  const currentInterestsCount = userInterests.length;
  const currentBookCoversCount = useMemo(
    () => new Set([...Object.keys(bookCoversByBookId), ...Object.keys(personalCovers)]).size,
    [bookCoversByBookId, personalCovers]
  );

  const countMatchedCoversForSource = (sourceId: string): number => {
    const catalog = bookSourceCatalogs[sourceId]?.catalog;
    if (catalog) {
      let count = 0;
      for (const book of catalog.books) {
        if (getCoverUriForCatalogBook(sourceId, book)) {
          count += 1;
        }
      }
      if (count > 0) return count;
    }
    const coversIndex = bookSourceCoversBySourceId[sourceId] ?? null;
    if (coversIndex?.covers) {
      return Object.keys(coversIndex.covers).length;
    }
    return 0;
  };

  const exportSize = useMemo(
    () => exportResult ? formatBackupByteSize(backupSizeInBytes(exportResult.json)) : '',
    [exportResult]
  );

  const exportPreviewText = useMemo(() => {
    if (!exportResult) return '';
    const full = exportResult.json;
    if (full.length <= LARGE_JSON_PREVIEW_CHAR_LIMIT) return full;
    return `${full.slice(0, 4000)}\n\n…（这里只显示开头，导出时会保存全部内容）`;
  }, [exportResult]);

  const exportAudioCounts = useMemo(
    () =>
      exportResult
        ? countVoiceSessionAudios(exportResult.snapshot.tables.voice_sessions)
        : currentBackupAudioCounts,
    [exportResult, currentBackupAudioCounts]
  );

  // ---- 8B · 墨韵四舱控制台 UI 状态与动效 ----
  const reduceMotion = useReduceMotion();
  const useNativeDriver = Platform.OS !== 'web';

  const [activeCabin, setActiveCabin] = useState<0 | 1 | 2 | 3>(tab);
  const hasAppUpdateAvailable = useAppStore(
    (s) => s.updateCheckStatus === 'available' && s.updateRelease !== null
  );
  const { slotWidth: segThumbWidth, trackProps: settingsTrackProps } = useIndicatorTrack(
    SETTINGS_CABINS.length, isObsidianTheme ? 5 : 4,
  );
  const segThumbTranslateX = useSlidingIndicator(activeCabin, segThumbWidth, reduceMotion);
  const cabinScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(
    null
  );

  const cabinOpacity = useRef(new Animated.Value(1)).current;
  const cabinTranslateY = useRef(new Animated.Value(0)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const depthScale = useRef(new Animated.Value(1)).current;
  const depthTranslateY = useRef(new Animated.Value(0)).current;
  const mediaSwapOpacity = useRef(new Animated.Value(1)).current;
  const mediaSwapY = useRef(new Animated.Value(0)).current;
  const heroSwapScale = useRef(new Animated.Value(1)).current;
  const refreshSpinAnim = useRef(new Animated.Value(0)).current;
  const voiceOrbPopScale = useRef(new Animated.Value(1)).current;
  const voiceEngineSwapOpacity = useRef(new Animated.Value(1)).current;
  const voiceEngineSwapY = useRef(new Animated.Value(0)).current;
  const prevVoiceOrbStyleRef = useRef(voiceOrbStyle);

  useEffect(() => {
    if (prevVoiceOrbStyleRef.current === voiceOrbStyle) return;
    prevVoiceOrbStyleRef.current = voiceOrbStyle;
    if (reduceMotion) return;
    voiceOrbPopScale.stopAnimation();
    voiceOrbPopScale.setValue(0.88);
    Animated.spring(voiceOrbPopScale, {
      toValue: 1,
      damping: 12,
      stiffness: 280,
      mass: 0.68,
      useNativeDriver,
    }).start();
  }, [voiceOrbStyle, voiceOrbPopScale, reduceMotion, useNativeDriver]);

  const isCurrentServiceConfigured = activeCabin === 0
    ? configured
    : activeCabin === 1
      ? Boolean(channelDiagnostics?.text.ready)
      : activeCabin === 2 && bookSources.length > 0;

  // Web 端隐藏滚动条 + 方案 A 清透冰玻源库动效样式
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const styleId = 'lumitalk-settings-8b-style';
    const css = `
      [data-settings-scroll="1"] { scrollbar-width: none !important; -ms-overflow-style: none !important; }
      [data-settings-scroll="1"]::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
      @keyframes ltSourceCardIn {
        0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.985); }
        100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
      }
      @keyframes ltSourceHeroSwap {
        0% { transform: scale(0.974); }
        55% { transform: scale(1.012); }
        100% { transform: scale(1); }
      }
      @keyframes ltSourceSheen {
        0%, 66% { transform: translateX(-140%) skewX(-18deg); opacity: 0; }
        80% { opacity: 0.34; }
        100% { transform: translateX(240%) skewX(-18deg); opacity: 0; }
      }
      @keyframes ltSourceDotPulse {
        0%, 100% { transform: scale(1); opacity: 1; }
        50% { transform: scale(1.42); opacity: 0.45; }
      }
      @keyframes ltSourceSpin {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      @keyframes ltSourceReveal {
        0% { opacity: 0; transform: translate3d(0, -6px, 0); }
        100% { opacity: 1; transform: translate3d(0, 0, 0); }
      }
      @keyframes ltSourcePop {
        0% { transform: scale(0.84); }
        58% { transform: scale(1.10); }
        100% { transform: scale(1); }
      }
      @keyframes ltSourceChipSelect {
        0% { transform: scale(0.93); }
        56% { transform: scale(1.045); }
        100% { transform: scale(1); }
      }
      @keyframes ltVoiceEq {
        0%, 100% { transform: scaleY(0.36); }
        46% { transform: scaleY(1.06); }
        76% { transform: scaleY(0.55); }
      }
      @keyframes ltVoiceHaloPulse {
        0%, 100% { transform: scale(0.96); opacity: 0.56; }
        50% { transform: scale(1.08); opacity: 0.92; }
      }
      @keyframes ltVoiceStageIn {
        0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(0.985); }
        100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
      }
      @keyframes ltVoiceEnginePop {
        0% { transform: scale(0.95); }
        58% { transform: scale(1.028); }
        100% { transform: scale(1); }
      }
      [data-voice-stage="1"] {
        animation: ltVoiceStageIn 0.34s cubic-bezier(0.22, 1.15, 0.36, 1) both;
        transition: transform 0.24s cubic-bezier(0.22, 1.2, 0.36, 1), border-color 0.24s ease, box-shadow 0.24s ease;
      }
      [data-voice-stage="1"]:hover {
        transform: translateY(-1.5px);
      }
      [data-voice-orb-halo="1"] {
        animation: ltVoiceHaloPulse 3.4s ease-in-out infinite;
      }
      [data-voice-orb-trigger="1"] {
        outline: none !important;
        transition: transform 0.24s cubic-bezier(0.22, 1.32, 0.36, 1);
      }
      [data-voice-orb-trigger="1"]:hover {
        transform: scale(1.07);
      }
      [data-voice-orb-trigger="1"]:active {
        transform: scale(0.93);
      }
      [data-voice-eq-bar="1"] {
        transform-origin: center;
        animation: ltVoiceEq 1.25s ease-in-out infinite;
      }
      [data-voice-engine="1"] {
        outline: none !important;
        transition: transform 0.19s cubic-bezier(0.22, 1.28, 0.36, 1), background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
      }
      [data-voice-engine="1"]:hover {
        transform: translateY(-1.5px);
      }
      [data-voice-engine="1"]:active {
        transform: scale(0.965);
      }
      [data-voice-engine-active="1"] {
        animation: ltVoiceEnginePop 0.28s cubic-bezier(0.22, 1.32, 0.36, 1) both;
      }
      [data-voice-btn="1"] {
        outline: none !important;
        transition: transform 0.18s cubic-bezier(0.22, 1.3, 0.36, 1), filter 0.18s ease, background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
      }
      [data-voice-btn="1"]:hover {
        transform: translateY(-1.5px);
        filter: brightness(1.03);
      }
      [data-voice-btn="1"]:active {
        transform: scale(0.965);
      }
      [data-voice-pref-row="1"] {
        outline: none !important;
        transition: background-color 0.18s ease;
      }
      [data-voice-pref-row="1"]:hover {
        background-color: rgba(128, 146, 136, 0.08);
      }
      [data-voice-orb-trigger="1"]:focus,
      [data-voice-engine="1"]:focus,
      [data-voice-btn="1"]:focus,
      [data-voice-pref-row="1"]:focus {
        outline: none !important;
      }
      [data-source-media-tab] {
        outline: none !important;
        transition: transform 0.18s cubic-bezier(0.22, 1.3, 0.36, 1), background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease;
      }
      [data-source-media-tab]:hover {
        transform: translateY(-1.5px);
      }
      [data-source-media-tab]:active {
        transform: scale(0.95);
      }
      [data-source-media-tab]:focus,
      [data-source-media-tab]:focus-visible,
      [data-source-pill="1"]:focus,
      [data-source-action="1"]:focus {
        outline: none !important;
      }
      [data-source-chip-active="1"] {
        animation: ltSourceChipSelect 0.28s cubic-bezier(0.22, 1.32, 0.36, 1) both;
      }
      [data-source-panel="1"] {
        animation: ltSourceCardIn 0.28s cubic-bezier(0.22, 1.15, 0.36, 1) both;
      }
      [data-source-hero="1"] {
        transition: transform 0.22s cubic-bezier(0.22, 1.2, 0.36, 1), border-color 0.24s ease, box-shadow 0.24s ease;
      }
      [data-source-hero="1"]:hover {
        transform: translateY(-1.5px);
      }
      [data-source-hero-swap="1"] {
        animation: ltSourceHeroSwap 0.34s cubic-bezier(0.22, 1.25, 0.36, 1) both;
      }
      [data-source-sheen="1"] {
        animation: ltSourceSheen 6.4s ease-in-out infinite;
      }
      [data-source-dot="1"] {
        animation: ltSourceDotPulse 2.2s ease-in-out infinite;
      }
      [data-source-spin="1"] {
        animation: ltSourceSpin 0.78s linear infinite;
      }
      [data-source-reveal="1"] {
        animation: ltSourceReveal 0.22s cubic-bezier(0.22, 1.15, 0.36, 1) both;
      }
      [data-source-count-pop="1"] {
        animation: ltSourcePop 0.28s cubic-bezier(0.22, 1.35, 0.36, 1) both;
      }
      [data-source-row="1"] {
        transition: transform 0.19s cubic-bezier(0.22, 1.24, 0.36, 1), background-color 0.18s ease, border-color 0.18s ease;
      }
      [data-source-row="1"]:hover {
        transform: translateY(-1.5px);
      }
      [data-source-action="1"] {
        transition: transform 0.2s cubic-bezier(0.22, 1.24, 0.36, 1), border-color 0.2s ease, box-shadow 0.2s ease;
      }
      [data-source-action="1"]:hover {
        transform: translateY(-2px);
      }
      [data-source-action="1"]:active {
        transform: scale(0.975);
      }
      [data-source-pill="1"] {
        transition: transform 0.16s cubic-bezier(0.22, 1.32, 0.36, 1), filter 0.16s ease, background-color 0.18s ease, border-color 0.18s ease;
      }
      [data-source-pill="1"]:hover {
        transform: translateY(-1px);
        filter: brightness(1.03);
      }
      [data-source-pill="1"]:active {
        transform: scale(0.95);
      }
      @media (prefers-reduced-motion: reduce) {
        [data-source-panel="1"],
        [data-source-hero-swap="1"],
        [data-source-sheen="1"],
        [data-source-dot="1"],
        [data-source-spin="1"],
        [data-source-reveal="1"],
        [data-source-count-pop="1"],
        [data-source-chip-active="1"],
        [data-voice-stage="1"],
        [data-voice-orb-halo="1"],
        [data-voice-eq-bar="1"],
        [data-voice-engine-active="1"] {
          animation: none !important;
        }
        [data-source-media-tab],
        [data-source-hero="1"],
        [data-source-row="1"],
        [data-source-action="1"],
        [data-source-pill="1"],
        [data-voice-stage="1"],
        [data-voice-orb-trigger="1"],
        [data-voice-engine="1"],
        [data-voice-btn="1"],
        [data-voice-pref-row="1"] {
          transition: none !important;
          transform: none !important;
        }
      }
    `;
    let el = document.getElementById(styleId) as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = styleId;
      document.head.appendChild(el);
    }
    el.textContent = css;
  }, []);

  // 刷新目录时旋转图标（原生与 Web 通用）
  useEffect(() => {
    if (!refreshingSourceId || reduceMotion) {
      refreshSpinAnim.stopAnimation();
      refreshSpinAnim.setValue(0);
      return;
    }
    refreshSpinAnim.setValue(0);
    const loop = Animated.loop(
      Animated.timing(refreshSpinAnim, {
        toValue: 1,
        duration: 760,
        easing: Easing.linear,
        useNativeDriver,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [refreshingSourceId, refreshSpinAnim, reduceMotion, useNativeDriver]);

  const handleSwitchSourceMediaTab = (next: BookSourceMediaKind) => {
    if (next === sourceMediaTab) return;
    setSourceMediaTab(next);
    setExpandedSourceMenuId(null);
    setPresetCategoryFilter('all');
    setPresetSearchQuery('');
    setCustomSourceFormOpen(false);
    handleStartNewBookSource(next);
    if (!reduceMotion) {
      mediaSwapOpacity.stopAnimation();
      mediaSwapY.stopAnimation();
      mediaSwapOpacity.setValue(0.15);
      mediaSwapY.setValue(8);
      Animated.parallel([
        Animated.timing(mediaSwapOpacity, {
          toValue: 1,
          duration: 240,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
        Animated.timing(mediaSwapY, {
          toValue: 0,
          duration: 260,
          easing: Easing.out(Easing.cubic),
          useNativeDriver,
        }),
      ]).start();
    }
  };

  const refreshSpinRotate = refreshSpinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  // 顶部状态绿点轻柔呼吸
  useEffect(() => {
    if (reduceMotion || !isCurrentServiceConfigured) {
      pulseAnim.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 0.45,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1100,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [isCurrentServiceConfigured, pulseAnim, reduceMotion, useNativeDriver]);

  // 弹窗打开时保持背景平稳不后退（与全局弹窗流畅体验保持一致）
  useEffect(() => {
    depthScale.setValue(1);
    depthTranslateY.setValue(0);
  }, [depthScale, depthTranslateY]);

  const handleSelectCabin = (next: 0 | 1 | 2 | 3) => {
    if (next === activeCabin) return;
    setShowKey(false);
    setShowVoiceKey(false);
    setShowBookSourceSecret(false);
    if (activeCabin === 1 && !savingText) textRequest.current?.abort();
    if (activeCabin === 2) bookProbe.current?.abort();
    setActiveCabin(next);
    cabinScrollRef.current?.scrollTo({ y: 0, animated: false });

    cabinOpacity.stopAnimation();
    cabinTranslateY.stopAnimation();

    if (reduceMotion) {
      cabinOpacity.setValue(1);
      cabinTranslateY.setValue(0);
      return;
    }

    cabinOpacity.setValue(0);
    cabinTranslateY.setValue(7);
    Animated.parallel([
      Animated.timing(cabinOpacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.cubic),
        useNativeDriver,
      }),
      Animated.timing(cabinTranslateY, {
        toValue: 0,
        duration: 260,
        easing: Easing.out(Easing.cubic),
        useNativeDriver,
      }),
    ]).start();
  };

  useEffect(() => {
    setActiveCabin(tab);
    cabinScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [tab]);

  const webInputNoOutline =
    Platform.OS === 'web'
      ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
      : null;

  const textMatchesSaved = isEditingSavedTextEndpoint && !apiKeyDraft.trim();
  const textReady = Boolean(textMatchesSaved && channelDiagnostics?.text.ready &&
    !busyText && visibleConnectionTestResult?.ok !== false);

  const topPillLabel = activeCabin === 1
    ? (channelDiagnostics?.text.ready ? '文字已配置' : '文字待连接')
    : activeCabin === 0
      ? (configured ? '语音已配置' : '语音待连接')
      : activeCabin === 2 && bookSources.length > 0
        ? `共 ${bookSources.length} 个已配源`
        : '';

  // ---- 舱 0：模型（方案 A · 朝霞冰透极速连接台） ----
  const renderModelCabin = () => (
    <View style={styles.cabinStack}>
      <SettingsTextServiceCard
        templates={AI_PROVIDER_TEMPLATES}
        providerId={providerId}
        activeTemplate={activeTemplate}
        textReady={textReady}
        endpointName={endpointName}
        baseUrl={baseUrl}
        modelName={modelName}
        apiKeyDraft={apiKeyDraft}
        showKey={showKey}
        requiresApiKey={requiresApiKey}
        canReuseTextKey={canReuseTextKey}
        secretLocation={secretLocation}
        busyText={busyText}
        savingText={savingText}
        testingText={testingText}
        connectionTestResult={visibleConnectionTestResult}
        googleNoticeSlot={
          providerId === GEMINI_LIVE_TEMPLATE.id ? <GoogleServiceNotice /> : undefined
        }
        onSelectTemplate={handleSelectTextTemplate}
        onChangeEndpointName={(text) => {
          setEndpointName(text);
          clearConnectionTestStatus();
        }}
        onChangeBaseUrl={(text) => {
          setBaseUrl(text);
          setApiKeyDraft('');
          setShowKey(false);
          clearConnectionTestStatus();
        }}
        onChangeModelName={(text) => {
          setModelName(text);
          clearConnectionTestStatus();
        }}
        onChangeApiKeyDraft={(text) => {
          setApiKeyDraft(text);
          clearConnectionTestStatus();
        }}
        onToggleShowKey={() => setShowKey((prev) => !prev)}
        onOpenModelPicker={openTextFormModelPicker}
        onRequestClearKey={() => setConfirmText(true)}
        onVerifyAndSave={() => void submitText(true)}
        onSaveOnly={() => void submitText(false)}
      />
    </View>
  );

  // ---- 舱 1：语音（方案 B · 暖阳声境一体化舞台 + 加强动效） ----
  const renderVoiceCabin = () => {
    const isGoogleSelected = selectedVoiceProvider === 'google';
    const providerAccent = isGoogleSelected
      ? activePalette.pine
      : isObsidianTheme
        ? '#75A8E8'
        : '#356192';
    const providerSoft = isGoogleSelected
      ? activePalette.pineSoft
      : isObsidianTheme
        ? 'rgba(117, 168, 232, 0.16)'
        : 'rgba(53, 97, 146, 0.11)';
    const providerBorder = isGoogleSelected
      ? activePalette.pineBorder
      : isObsidianTheme
        ? 'rgba(117, 168, 232, 0.36)'
        : 'rgba(53, 97, 146, 0.28)';
    const warmAccentColor = isObsidianTheme ? '#F4A66C' : '#A34C1E';
    const stageWarmWash =
      Platform.OS === 'web'
        ? ({
            backgroundImage: isObsidianTheme
              ? 'radial-gradient(280px 190px at 14% 42%, rgba(244, 166, 108, 0.22) 0%, transparent 68%)'
              : 'radial-gradient(280px 190px at 14% 42%, rgba(232, 135, 84, 0.20) 0%, transparent 68%)',
          } as unknown as ViewStyle)
        : null;
    const channelGlowWash =
      Platform.OS === 'web'
        ? ({
            backgroundImage: isGoogleSelected
              ? isObsidianTheme
                ? 'radial-gradient(240px 160px at 92% 4%, rgba(61, 209, 154, 0.14) 0%, transparent 66%)'
                : 'radial-gradient(240px 160px at 92% 4%, rgba(31, 95, 70, 0.10) 0%, transparent 66%)'
              : isObsidianTheme
                ? 'radial-gradient(240px 160px at 92% 4%, rgba(117, 168, 232, 0.16) 0%, transparent 66%)'
                : 'radial-gradient(240px 160px at 92% 4%, rgba(53, 97, 146, 0.10) 0%, transparent 66%)',
          } as unknown as ViewStyle)
        : null;
    const webVoiceBtnAttr =
      Platform.OS === 'web' ? ({ dataSet: { voiceBtn: '1' } } as Record<string, unknown>) : {};
    const webVoiceRevealAttr =
      Platform.OS === 'web' ? ({ dataSet: { sourceReveal: '1' } } as Record<string, unknown>) : {};
    const openAIConfiguredSummary = openAIEndpoint
      ? (() => {
          let host = '';
          try {
            host = new URL(openAIEndpoint.wsBaseUrl?.trim() || openAIEndpoint.baseUrl.trim()).host;
          } catch {
            host = '';
          }
          const modeTag = openAIEndpointIsDirect
            ? openAIEndpoint.wsBaseUrl?.trim() ? '中转直连' : '密钥直连'
            : '凭证服务';
          return host ? `${modeTag} · ${host}` : modeTag;
        })()
      : '密钥 / 中转';

    return (
    <View style={styles.cabinStack}>
      {/* 1. 顶部“暖阳声境”一体化舞台（动态语音球 + 当前音色与双快捷入口合二为一） */}
      <View
        style={[styles.voiceStageCard, stageWarmWash]}
        {...(Platform.OS === 'web'
          ? ({ dataSet: { voiceStage: '1' } } as Record<string, unknown>)
          : {})}
      >
        {Platform.OS === 'web' && !reduceMotion ? (
          <View
            pointerEvents="none"
            style={styles.sourceHeroSheen}
            {...({ dataSet: { sourceSheen: '1' } } as Record<string, unknown>)}
          />
        ) : null}

        <View style={styles.voiceStageTopRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`语音球样式，当前为${VOICE_ORB_STYLE_LABELS[voiceOrbStyle]}，点击更换`}
            accessibilityValue={{ text: VOICE_ORB_STYLE_LABELS[voiceOrbStyle] }}
            onPress={() => setOrbStyleOpen(true)}
            style={({ pressed }) => [
              styles.voiceOrbStageBtn,
              webInputNoOutline,
              pressed && { transform: [{ scale: 0.94 }] },
            ]}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { voiceOrbTrigger: '1' } } as Record<string, unknown>)
              : {})}
          >
            <View
              pointerEvents="none"
              style={styles.voiceOrbHalo}
              {...(Platform.OS === 'web' && !reduceMotion
                ? ({ dataSet: { voiceOrbHalo: '1' } } as Record<string, unknown>)
                : {})}
            />
            <Animated.View
              pointerEvents="none"
              style={{ transform: [{ scale: voiceOrbPopScale }] }}
            >
              <VoiceOrb
                state={configured ? 'listening' : 'idle'}
                diameter={50}
                orbStyle={voiceOrbStyle}
                reduceMotion={reduceMotion || !screenFocused || orbStyleOpen}
                statusLabel=""
              />
            </Animated.View>
          </Pressable>

          <View style={styles.voiceStageCopy}>
            <View style={styles.voiceStageEyebrowRow}>
              <View
                style={[styles.voiceStageLiveDot, { backgroundColor: warmAccentColor }]}
                {...(Platform.OS === 'web' && !reduceMotion
                  ? ({ dataSet: { sourceDot: '1' } } as Record<string, unknown>)
                  : {})}
              />
              <Text style={[styles.voiceStageEyebrow, { color: warmAccentColor }]} numberOfLines={1}>
                当前声境 · {VOICE_ORB_STYLE_LABELS[voiceOrbStyle]}
              </Text>
            </View>
            <Text style={styles.voiceStageTitle} numberOfLines={1} ellipsizeMode="tail">
              {voiceStageMeta.title}
            </Text>
            <Text style={styles.voiceStageSub} numberOfLines={1} ellipsizeMode="tail">
              {voiceStageMeta.detail}
            </Text>
          </View>
        </View>

        <View style={styles.voiceStageActionsRow}>
          <Pressable
            onPress={() => router.push('/speech-settings' as Href)}
            accessibilityRole="button"
            accessibilityLabel={`声音与朗读，${voiceStageMeta.summary}`}
            style={({ pressed }) => [
              styles.voiceStageActionPrimary,
              webInputNoOutline,
              pressed && { transform: [{ scale: 0.96 }] },
            ]}
            {...webVoiceBtnAttr}
          >
            <LivingVoiceWaveIcon
              color={warmAccentColor}
              mode="ambient"
              size="mini"
              showAmbientGlow
              reduceMotion={reduceMotion}
              isDark={isObsidianTheme}
            />
            <Text style={styles.voiceStageActionPrimaryText} numberOfLines={1}>
              音色与试听
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setOrbStyleOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="切换语音球样式"
            accessibilityValue={{ text: VOICE_ORB_STYLE_LABELS[voiceOrbStyle] }}
            style={({ pressed }) => [
              styles.voiceStageActionSecondary,
              webInputNoOutline,
              pressed && { transform: [{ scale: 0.96 }] },
            ]}
            {...webVoiceBtnAttr}
          >
            <Text style={styles.voiceStageActionSecondaryText} numberOfLines={1}>
              语音球样式
            </Text>
            <ChevronIcon size={13} color={iconMutedColor} />
          </Pressable>
        </View>
      </View>

      {/* 2. 实时通话通道 · 冰玻双卡引擎选择（消除双大深绿按钮打架与悬空高级文字链） */}
      <View
        style={[styles.voiceChannelCard, channelGlowWash]}
        {...(Platform.OS === 'web'
          ? ({ dataSet: { voiceChannel: '1' } } as Record<string, unknown>)
          : {})}
      >
        <View style={styles.voiceChannelHead}>
          <View style={styles.voiceChannelTitleRow}>
            <View
              style={[
                styles.voiceChannelIconBox,
                { backgroundColor: providerSoft, borderColor: providerBorder },
              ]}
            >
              <MicIcon size={15} color={providerAccent} />
            </View>
            <View style={styles.voiceChannelTitleCol}>
              <Text style={styles.cardTitle}>实时通话通道</Text>
              <Text style={styles.voiceChannelSub} numberOfLines={2}>
                {openAIEndpoint
                  ? configured
                    ? `OpenAI Realtime · ${openAIConfiguredSummary}`
                    : 'OpenAI Realtime 待连接'
                  : configured
                    ? officialGoogleVoiceEndpoint
                      ? 'Google Gemini Live · 官方直连'
                      : `${voiceEndpoint?.name || 'Gemini Live'} · 已就绪`
                    : '语音与文字模型独立配置'}
              </Text>
            </View>
          </View>

          {(selectedVoiceProvider === 'google' || (selectedVoiceProvider === 'openai' && openAIAvailable)) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={advanced ? '收起高级设置' : '高级设置'}
              aria-expanded={advanced}
              disabled={voiceBusy}
              onPress={() => {
                setAdvanced((value) => !value);
                setShowVoiceKey(false);
                setShowOpenAIDirectKey(false);
                setOpenAIStatus(null);
              }}
              hitSlop={resolveTouchHitSlop(34)}
              style={({ pressed }) => [
                styles.voiceAdvPill,
                advanced && {
                  backgroundColor: providerSoft,
                  borderColor: providerBorder,
                },
                webInputNoOutline,
                (voiceBusy || pressed) && { opacity: 0.78 },
              ]}
              {...webVoiceBtnAttr}
            >
              <Text
                style={[
                  styles.voiceAdvPillText,
                  advanced && { color: providerAccent },
                ]}
              >
                {advanced ? '收起中转' : '高级中转'}
              </Text>
              <View
                style={
                  advanced
                    ? { transform: [{ rotate: '90deg' }] }
                    : undefined
                }
              >
                <ChevronIcon
                  size={12}
                  color={advanced ? providerAccent : iconPineColor}
                />
              </View>
            </Pressable>
          )}
        </View>

        {/* 双卡引擎选择器 */}
        <View style={styles.voiceEngineGrid}>
          {REALTIME_VOICE_PROVIDERS.map(({ id, label, shortTitle, sub }) => {
            const selected = selectedVoiceProvider === id;
            const isItemGoogle = id === 'google';
            const itemAccent = isItemGoogle
              ? activePalette.pine
              : isObsidianTheme
                ? '#75A8E8'
                : '#356192';
            const itemSoft = isItemGoogle
              ? activePalette.pineSoft
              : isObsidianTheme
                ? 'rgba(117, 168, 232, 0.16)'
                : 'rgba(53, 97, 146, 0.11)';
            const itemBorder = isItemGoogle
              ? activePalette.pineBorder
              : isObsidianTheme
                ? 'rgba(117, 168, 232, 0.38)'
                : 'rgba(53, 97, 146, 0.32)';
            const itemConnected = isItemGoogle ? googleReady : openAIReady;
            const itemSubLine =
              itemConnected && voiceEndpoint
                ? voiceEndpoint.model
                : sub;

            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected, disabled: voiceBusy }}
                disabled={voiceBusy}
                onPress={() => selectVoiceProvider(id)}
                style={({ pressed }) => [
                  styles.voiceEngineCard,
                  selected && {
                    backgroundColor: itemSoft,
                    borderColor: itemBorder,
                    borderWidth: 1.5,
                  },
                  webInputNoOutline,
                  (pressed || voiceBusy) && styles.btnDisabled,
                ]}
                {...(Platform.OS === 'web'
                  ? ({
                      dataSet: {
                        voiceEngine: '1',
                        voiceProviderId: id,
                        ...(selected ? { voiceEngineActive: '1' } : {}),
                      },
                    } as Record<string, unknown>)
                  : {})}
              >
                <View style={styles.voiceEngineTop}>
                  <Text
                    style={[
                      styles.voiceEngineTitle,
                      selected && { color: itemAccent },
                    ]}
                    numberOfLines={2}
                    adjustsFontSizeToFit
                    minimumFontScale={0.86}
                  >
                    {shortTitle}
                  </Text>
                  <View
                    style={[
                      styles.voiceEngineDot,
                      selected
                        ? { backgroundColor: itemAccent }
                        : {
                            backgroundColor: 'transparent',
                            borderWidth: 1.6,
                            borderColor: isObsidianTheme
                              ? 'rgba(195, 214, 205, 0.52)'
                              : 'rgba(25, 45, 36, 0.34)',
                          },
                    ]}
                    {...(Platform.OS === 'web' && itemConnected && selected
                      ? ({ dataSet: { sourceDot: '1' } } as Record<string, unknown>)
                      : {})}
                  />
                </View>
                <Text
                  style={[
                    styles.voiceEngineMeta,
                    itemConnected && selected && { color: itemAccent },
                  ]}
                  numberOfLines={1}
                  ellipsizeMode="middle"
                >
                  {itemSubLine}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* 随引擎切换平滑淡入的通道详情与主动作 */}
        <Animated.View
          style={{
            gap: 10,
            opacity: voiceEngineSwapOpacity,
            transform: [{ translateY: voiceEngineSwapY }],
          }}
        >
          {selectedVoiceProvider === 'openai' && !openAIAvailable && (
            <Text style={styles.cardSubtitle}>
              OpenAI Realtime 目前支持网页端与 Android 端，iOS 端敬请期待。
            </Text>
          )}

          {configured && voiceEndpoint ? (
            <View style={styles.voiceModelStrip}>
              <View style={styles.modelBarCopy}>
                <Text style={styles.modelBarLabel}>
                  {openAIEndpoint ? '当前生效模型（OpenAI）' : '当前生效模型（Google）'}
                </Text>
                <Text style={styles.modelBarValue} numberOfLines={1} ellipsizeMode="middle">
                  {voiceEndpoint.model}
                </Text>
              </View>
              {((!openAIEndpoint && selectedVoiceProvider === 'google') ||
                (openAIEndpoint && openAIEndpointIsDirect && selectedVoiceProvider === 'openai')) && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="获取可用实时语音模型并切换"
                  disabled={voiceBusy}
                  onPress={openVoiceQuickModelPicker}
                  style={({ pressed }) => [
                    styles.voiceModelSwitchPill,
                    { borderColor: providerBorder, backgroundColor: providerSoft },
                    webInputNoOutline,
                    (voiceBusy || pressed) && styles.btnDisabled,
                  ]}
                  {...webVoiceBtnAttr}
                >
                  <RefreshIcon size={12} color={providerAccent} />
                  <Text style={[styles.voiceModelSwitchText, { color: providerAccent }]}>
                    换模型
                  </Text>
                </Pressable>
              )}
            </View>
          ) : null}

          {selectedVoiceProvider === 'google' ? (
            <>
              <Text style={styles.voiceChannelHint}>
                {configured && !openAIEndpoint
                  ? `通话会发送麦克风声音和你选中的书摘，检查连接不打开麦克风。${activeVoiceDestination?.host ? ` 当前地址 ${activeVoiceDestination.host}。` : ''}`
                  : '使用自己的 Google API 密钥，语音与文字互不影响。'}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={voiceBusy}
                onPress={() => (googleReady ? void probeConnection() : setSetup(true))}
                style={({ pressed }) => [
                  styles.voicePrimaryCta,
                  webInputNoOutline,
                  (voiceBusy || pressed) && styles.btnDisabled,
                  pressed && { transform: [{ scale: 0.975 }] },
                ]}
                {...webVoiceBtnAttr}
              >
                <Text style={styles.voicePrimaryCtaText}>
                  {checking ? '正在检查…' : googleReady ? '检查语音连接' : '配置 Google 语音密钥'}
                </Text>
              </Pressable>
            </>
          ) : openAIAvailable ? (
            <>
              <Text style={styles.voiceChannelHint}>
                {openAIReady
                  ? `通话会发送麦克风声音和你选中的书摘，检查连接不打开麦克风。${activeOpenAIHost ? ` 当前地址 ${activeOpenAIHost}。` : ''}`
                  : '使用自己的 OpenAI API 密钥或中转地址，语音与文字可分开配置。'}
              </Text>
              <Pressable
                accessibilityRole="button"
                disabled={voiceBusy}
                onPress={() => (openAIReady ? void probeOpenAIConnection() : setOpenAISetup(true))}
                style={({ pressed }) => [
                  styles.voicePrimaryCta,
                  webInputNoOutline,
                  (voiceBusy || pressed) && styles.btnDisabled,
                  pressed && { transform: [{ scale: 0.975 }] },
                ]}
                {...webVoiceBtnAttr}
              >
                <Text style={styles.voicePrimaryCtaText}>
                  {checking ? '正在检查…' : openAIReady ? '检查语音连接' : '配置 OpenAI 语音密钥'}
                </Text>
              </Pressable>
            </>
          ) : null}

          {((selectedVoiceProvider === 'google' && googleReady) ||
            (selectedVoiceProvider === 'openai' && openAIAvailable && openAIReady && openAIEndpointIsDirect) ||
            Boolean(voiceEndpoint)) && (
            <View style={styles.voiceSecondaryRow}>
              {selectedVoiceProvider === 'google' && googleReady && (
                <Pressable
                  accessibilityRole="button"
                  disabled={voiceBusy}
                  onPress={() => setSetup(true)}
                  hitSlop={resolveTouchHitSlop(36)}
                  style={({ pressed }) => [
                    styles.voiceSecondaryChip,
                    webInputNoOutline,
                    pressed && { opacity: 0.78 },
                  ]}
                  {...webVoiceBtnAttr}
                >
                  <Text style={styles.voiceSecondaryChipText}>更换密钥</Text>
                </Pressable>
              )}
              {selectedVoiceProvider === 'openai' && openAIAvailable && openAIReady && openAIEndpointIsDirect && (
                <Pressable
                  accessibilityRole="button"
                  disabled={voiceBusy}
                  onPress={() => setOpenAISetup(true)}
                  hitSlop={resolveTouchHitSlop(36)}
                  style={({ pressed }) => [
                    styles.voiceSecondaryChip,
                    webInputNoOutline,
                    pressed && { opacity: 0.78 },
                  ]}
                  {...webVoiceBtnAttr}
                >
                  <Text style={styles.voiceSecondaryChipText}>更换密钥</Text>
                </Pressable>
              )}
              {voiceEndpoint && (
                <Pressable
                  accessibilityRole="button"
                  disabled={voiceBusy}
                  onPress={() => setConfirmVoice(true)}
                  hitSlop={resolveTouchHitSlop(36)}
                  style={({ pressed }) => [
                    styles.voiceSecondaryDangerChip,
                    webInputNoOutline,
                    pressed && { opacity: 0.78 },
                  ]}
                  {...webVoiceBtnAttr}
                >
                  <Text style={styles.voiceSecondaryDangerText} numberOfLines={1}>
                    移除语音
                  </Text>
                </Pressable>
              )}
            </View>
          )}
        </Animated.View>
      </View>

      {advanced && selectedVoiceProvider === 'openai' && openAIAvailable ? (
        <View style={styles.sourceFormGlassCard} {...webVoiceRevealAttr}>
          <Text style={styles.cardTitle}>自定义 OpenAI Realtime 服务</Text>
          <Text style={styles.cardSubtitle}>
            支持填写中转站地址、切换实时语音模型，或改用自建 HTTPS 凭证服务。请确认地址可信。
          </Text>
          <View style={styles.chipRow}>
            {(
              [
                { id: 'direct', label: '自带密钥 / 中转直连' },
                { id: 'broker', label: '自建凭证服务' },
              ] as const
            ).map(({ id, label }) => {
              const activeMode = openAIConnMode === id;
              return (
                <Pressable
                  key={id}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: activeMode, disabled: voiceBusy }}
                  disabled={voiceBusy}
                  onPress={() => {
                    setOpenAIConnModeChoice(id);
                    setOpenAIStatus(null);
                  }}
                  style={({ pressed }) => [
                    styles.providerChip,
                    activeMode && styles.providerChipActive,
                    (pressed || voiceBusy) && styles.btnDisabled,
                  ]}
                >
                  <Text
                    style={[
                      styles.providerChipText,
                      activeMode && styles.providerChipTextActive,
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {openAIConnMode === 'direct' ? (
            <>
              <View style={styles.formField}>
                <Text style={styles.formLabel}>OpenAI Base URL（官方或中转地址）</Text>
                <TextInput
                  value={openAIDirectBaseUrl}
                  editable={!voiceBusy}
                  accessibilityLabel="OpenAI HTTPS Base URL"
                  placeholder={OPENAI_OFFICIAL_BASE_URL}
                  placeholderTextColor={activePalette.subtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  onChangeText={(value) => {
                    setOpenAIDirectBaseDraft(value);
                    setOpenAIStatus(null);
                  }}
                  style={[styles.textInput, styles.monoInput, webInputNoOutline]}
                />
              </View>
              <View style={styles.formField}>
                <Text style={styles.formLabel}>WebSocket 实时语音 URL（中转站必填，官方可留空）</Text>
                <TextInput
                  value={openAIDirectWsUrl}
                  editable={!voiceBusy}
                  accessibilityLabel="OpenAI WebSocket 实时语音地址"
                  placeholder="wss://api.openai.com/v1/realtime"
                  placeholderTextColor={activePalette.subtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  onChangeText={(value) => {
                    setOpenAIDirectWsDraft(value);
                    setOpenAIStatus(null);
                  }}
                  style={[styles.textInput, styles.monoInput, webInputNoOutline]}
                />
              </View>
              <View style={styles.formField}>
                <View style={styles.fieldLabelRow}>
                  <Text style={styles.formLabel}>实时语音模型名称</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="获取可用 OpenAI 实时语音模型"
                    disabled={voiceBusy}
                    onPress={openOpenAIDirectModelPicker}
                    style={({ pressed }) => [
                      styles.modelFetchChip,
                      voiceBusy && styles.btnDisabled,
                      pressed && { opacity: 0.78 },
                    ]}
                  >
                    <RefreshIcon size={12} color={iconPineColor} />
                    <Text style={styles.modelFetchChipText}>获取可用模型</Text>
                  </Pressable>
                </View>
                <View style={styles.chipRow}>
                  {OPENAI_REALTIME_MODEL_OPTIONS.map((opt) => {
                    const picked = openAIDirectModel.trim() === opt.id;
                    return (
                      <Pressable
                        key={opt.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: picked, disabled: voiceBusy }}
                        disabled={voiceBusy}
                        onPress={() => {
                          setOpenAIDirectModelDraft(opt.id);
                          setOpenAIStatus(null);
                        }}
                        style={({ pressed }) => [
                          styles.providerChip,
                          picked && styles.providerChipActive,
                          (pressed || voiceBusy) && styles.btnDisabled,
                        ]}
                      >
                        <Text
                          style={[
                            styles.providerChipText,
                            picked && styles.providerChipTextActive,
                          ]}
                        >
                          {opt.id}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <TextInput
                  value={openAIDirectModel}
                  editable={!voiceBusy}
                  accessibilityLabel="OpenAI 实时语音模型名称"
                  placeholder={OPENAI_REALTIME_MODEL}
                  placeholderTextColor={activePalette.subtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={(value) => {
                    setOpenAIDirectModelDraft(value);
                    setOpenAIStatus(null);
                  }}
                  style={[styles.textInput, styles.monoInput, webInputNoOutline]}
                />
              </View>
              <View style={styles.formField}>
                <View style={styles.keyLabelRow}>
                  <Text style={styles.formLabel}>独立语音密钥（不覆盖文字 Key）</Text>
                  {canReuseOpenAIDirectKey ? (
                    <Badge
                      label="已单独保存"
                      tone="sage"
                      icon={<LockIcon size={12} color={iconPineColor} />}
                    />
                  ) : null}
                </View>
                <View style={styles.keyInputRow}>
                  <TextInput
                    value={openAIDirectKey}
                    editable={!voiceBusy}
                    accessibilityLabel="OpenAI 实时语音 API 密钥"
                    placeholder={
                      canReuseOpenAIDirectKey
                        ? '留空可沿用当前语音密钥'
                        : 'sk-... 或中转站 API 密钥'
                    }
                    placeholderTextColor={activePalette.subtle}
                    autoComplete="off"
                    importantForAutofill="noExcludeDescendants"
                    autoCapitalize="none"
                    autoCorrect={false}
                    secureTextEntry={!showOpenAIDirectKey}
                    onChangeText={(value) => {
                      setOpenAIDirectKey(value);
                      setOpenAIStatus(null);
                    }}
                    style={[
                      styles.textInput,
                      styles.monoInput,
                      styles.keyInputFlex,
                      webInputNoOutline,
                    ]}
                  />
                  <Pressable
                    onPress={() => setShowOpenAIDirectKey((prev) => !prev)}
                    accessibilityRole="button"
                    style={({ pressed }) => [
                      styles.toggleKeyBtn,
                      pressed && { opacity: 0.72 },
                    ]}
                  >
                    <Text style={styles.toggleKeyText}>
                      {showOpenAIDirectKey ? '隐藏' : '显示'}
                    </Text>
                  </Pressable>
                </View>
              </View>
              <OpenAIServiceNotice />
              {openAIStatus && (
                <View style={[styles.probeBanner, openAIStatus.ok ? styles.probeBannerOk : styles.probeBannerErr]}>
                  <Text accessibilityLiveRegion="polite" style={[styles.probeText,
                    openAIStatus.ok ? styles.probeTextOk : styles.probeTextErr]}>{openAIStatus.message}</Text>
                </View>
              )}
              <PrimaryButton
                disabled={
                  voiceBusy ||
                  (!canReuseOpenAIDirectKey && !openAIDirectKey.trim()) ||
                  !openAIDirectModel.trim()
                }
                label={
                  savingVoice
                    ? '正在保存…'
                    : checking
                      ? '正在验证语音连接…'
                      : '验证并保存语音设置'
                }
                onPress={() => void checkOpenAIConnection()}
              />
            </>
          ) : (
            <>
              <Text style={styles.cardSubtitle}>
                使用自建 HTTPS 凭证服务（tools/openai-voice）。OpenAI 项目密钥保存在服务端，客户端仅凭访问码换取 60 秒临时票据。
              </Text>
              <View style={styles.formField}>
                <Text style={styles.formLabel}>HTTPS 凭证服务地址</Text>
                <TextInput
                  value={openAIBrokerUrl}
                  editable={!voiceBusy}
                  accessibilityLabel="OpenAI HTTPS 凭证服务地址"
                  placeholder="https://voice.example.com"
                  placeholderTextColor={activePalette.subtle}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  onChangeText={(value) => {
                    setOpenAIBrokerDraft(value);
                    setOpenAIAccessCode('');
                    setOpenAIStatus(null);
                  }}
                  style={[styles.textInput, styles.monoInput, webInputNoOutline]}
                />
              </View>
              <View style={styles.formField}>
                <Text style={styles.formLabel}>服务访问码</Text>
                <TextInput
                  value={openAIAccessCode}
                  editable={!voiceBusy}
                  accessibilityLabel="OpenAI 凭证服务访问码"
                  placeholder={canReuseOpenAIAccessCode ? '留空可检查已保存的连接' : '填写自建服务的访问码'}
                  placeholderTextColor={activePalette.subtle}
                  autoComplete="off"
                  importantForAutofill="noExcludeDescendants"
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  onChangeText={(value) => {
                    setOpenAIAccessCode(value);
                    setOpenAIStatus(null);
                  }}
                  style={[styles.textInput, styles.monoInput, webInputNoOutline]}
                />
              </View>
              {openAIStatus && (
                <View style={[styles.probeBanner, openAIStatus.ok ? styles.probeBannerOk : styles.probeBannerErr]}>
                  <Text accessibilityLiveRegion="polite" style={[styles.probeText,
                    openAIStatus.ok ? styles.probeTextOk : styles.probeTextErr]}>{openAIStatus.message}</Text>
                </View>
              )}
              <PrimaryButton
                disabled={voiceBusy || !openAIBrokerUrl.trim() || (!canReuseOpenAIAccessCode && !openAIAccessCode.trim())}
                label={savingVoice ? '正在保存…' : checking ? '正在检查…' : '验证并保存语音设置'}
                onPress={() => void checkOpenAIConnection()}
              />
            </>
          )}
        </View>
      ) : null}
      {advanced && selectedVoiceProvider === 'google' ? (
        <View style={styles.sourceFormGlassCard} {...webVoiceRevealAttr}>
          <Text style={styles.cardTitle}>自定义 Gemini Live 服务</Text>
        <Text style={styles.cardSubtitle}>请确认地址可信。密钥与通话内容会发送到此地址，建议优先使用 Google 官方服务。</Text>
        <View style={styles.formField}>
          <Text style={styles.formLabel}>Gemini Live Base URL</Text>
          <TextInput
            keyboardType="url" inputMode="url" accessibilityLabel="语音服务地址"
            value={voiceBaseUrl}
            onChangeText={value => {
              setVoiceBaseUrl(value);
              setVoiceApiKeyDraft('');
              setShowVoiceKey(false);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="https://generativelanguage.googleapis.com"
            placeholderTextColor={activePalette.subtle}
            style={[styles.textInput, styles.monoInput, webInputNoOutline]}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>
            WebSocket 实时语音 URL（支持中转地址）
          </Text>
          <TextInput
            keyboardType="url" inputMode="url" accessibilityLabel="实时语音地址"
            value={voiceWsBaseUrl}
            onChangeText={value => {
              setVoiceWsBaseUrl(value);
              setVoiceApiKeyDraft('');
              setShowVoiceKey(false);
            }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="wss://generativelanguage.googleapis.com/ws/..."
            placeholderTextColor={activePalette.subtle}
            style={[styles.textInput, styles.monoInput, webInputNoOutline]}
          />
        </View>

        <View style={styles.formField}>
          <Text accessibilityLiveRegion="polite" style={[styles.cardSubtitle,
            voiceDestination.issue && { color: '#A73A25' }]}>
            {voiceDestination.issue || `通话音频和语音密钥将发送给 ${voiceDestination.host}`}
          </Text>
          <View style={styles.fieldLabelRow}>
            <Text style={styles.formLabel}>实时语音模型名称</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="获取可用实时语音模型"
              disabled={savingVoice || removingVoice}
              onPress={openVoiceFormModelPicker}
              style={({ pressed }) => [
                styles.modelFetchChip,
                (savingVoice || removingVoice) && styles.btnDisabled,
                pressed && { opacity: 0.78 },
              ]}
            >
              <RefreshIcon size={12} color={iconPineColor} />
              <Text style={styles.modelFetchChipText}>获取可用模型</Text>
            </Pressable>
          </View>
          <TextInput
            value={voiceModelName}
            onChangeText={value => { setVoiceModelName(value); setVoiceApiKeyDraft(''); setShowVoiceKey(false); }}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="gemini-4-live"
            placeholderTextColor={activePalette.subtle}
            style={[styles.textInput, styles.monoInput, webInputNoOutline]}
          />
        </View>

        <View style={styles.formField}>
          <View style={styles.keyLabelRow}>
            <Text style={styles.formLabel}>独立语音密钥（不覆盖文字 Key）</Text>
            {isEditingSavedVoiceEndpoint && hasVoiceApiKey ? (
              <Badge
                label="已单独保存"
                tone="sage"
                icon={<LockIcon size={12} color={iconPineColor} />}
              />
            ) : null}
          </View>
          <View style={styles.keyInputRow}>
            <TextInput
              value={voiceApiKeyDraft}
              autoComplete="off" textContentType="none" importantForAutofill="noExcludeDescendants"
              accessibilityLabel="语音服务密钥"
              onChangeText={setVoiceApiKeyDraft}
              secureTextEntry={!showVoiceKey}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={
                isEditingSavedVoiceEndpoint && hasVoiceApiKey
                  ? '留空可沿用当前语音密钥'
                  : 'AIza••••••••••••••••（Google AI Studio Key）'
              }
              placeholderTextColor={activePalette.subtle}
              style={[
                styles.textInput,
                styles.monoInput,
                styles.keyInputFlex,
                webInputNoOutline,
              ]}
            />
            <Pressable
              onPress={() => setShowVoiceKey((prev) => !prev)}
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.toggleKeyBtn,
                pressed && { opacity: 0.72 },
              ]}
            >
              <Text style={styles.toggleKeyText}>
                {showVoiceKey ? '隐藏' : '显示'}
              </Text>
            </Pressable>
          </View>
        </View>

        {voiceProviderId === GEMINI_LIVE_TEMPLATE.id && <GoogleServiceNotice/>}
        <View style={styles.actionRow}>
          <Pressable
            onPress={() => void handleSaveVoiceOnly()}
            disabled={savingVoice || removingVoice}
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.dawnBtn,
              styles.flex1,
              (savingVoice || removingVoice) && styles.btnDisabled,
              pressed && { transform: [{ scale: 0.97 }] },
            ]}
          >
            <Text style={styles.dawnBtnText}>
              {savingVoice ? '保存中…' : '保存语音设置'}
            </Text>
          </Pressable>
        </View>
      </View>
      ) : null}

      {openAIAndroidCheckEnabled && (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/openai-voice-check' as Href)}
          style={({ pressed }) => [
            styles.voiceChannelCard,
            styles.switchRow,
            webInputNoOutline,
            pressed && { opacity: 0.8 },
          ]}
          {...webVoiceBtnAttr}
        >
          <View style={styles.switchCopy}>
            <Text style={styles.speechFeatureTitle}>OpenAI 通话验证工具</Text>
            <Text style={styles.switchSub}>独立测试插话、输出切换和原声回听</Text>
          </View>
          <ChevronIcon size={15} color={iconMutedColor} />
        </Pressable>
      )}

      {/* 3. 轻盈无框“伴读与隐私”开关分组（方案 B 标志性极简呼吸感） */}
      <View
        style={styles.voicePrefsSection}
        {...(Platform.OS === 'web'
          ? ({ dataSet: { voicePrefs: '1' } } as Record<string, unknown>)
          : {})}
      >
        <Text style={styles.voicePrefsKicker}>伴读与隐私</Text>

        <Pressable
          onPress={() =>
            void setVoiceLiveCoachingEnabled(!voiceLiveCoachingEnabled)
          }
          accessibilityRole="switch"
          accessibilityLabel="实时纠正提示"
          accessibilityHint="练习中给出简短建议，关闭后专注对话"
          aria-checked={voiceLiveCoachingEnabled}
          style={[styles.voicePrefRow, webInputNoOutline]}
          {...(Platform.OS === 'web'
            ? ({ dataSet: { voicePrefRow: '1' } } as Record<string, unknown>)
            : {})}
        >
          <View style={styles.switchCopy}>
            <Text style={styles.switchTitle}>实时纠正提示</Text>
            <Text style={styles.switchSub}>
              练习中给出简短建议，关闭后专注对话
            </Text>
          </View>
          <SwitchIndicator
            value={voiceLiveCoachingEnabled}
            activeColor={activePalette.primarySolid}
          />
        </Pressable>

        <View style={styles.voicePrefDivider} />

        <Pressable
          onPress={() => handleToggleAllowUserNote(!allowUserNoteInVoiceTools)}
          accessibilityRole="switch"
          accessibilityLabel="允许 AI 使用读书批注"
          accessibilityHint="开启后，通话中可发送与问题相关的个人批注"
          aria-checked={allowUserNoteInVoiceTools}
          style={[styles.voicePrefRow, webInputNoOutline]}
          {...(Platform.OS === 'web'
            ? ({ dataSet: { voicePrefRow: '1' } } as Record<string, unknown>)
            : {})}
        >
          <View style={styles.switchCopy}>
            <Text style={styles.switchTitle}>允许 AI 使用读书批注</Text>
            <Text style={styles.switchSub}>
              {allowUserNoteInVoiceTools
                ? '通话中可发送与问题相关的个人批注'
                : '关闭时，语音检索不会发送个人批注'}
            </Text>
          </View>
          <SwitchIndicator
            value={allowUserNoteInVoiceTools}
            activeColor={activePalette.warm}
          />
        </Pressable>
      </View>
    </View>
    );
  };

  // ---- 舱 2：书源（方案 A · 清透冰玻源库工作台 + 加强动效） ----
  const renderMediaKindIcon = (kind: BookSourceMediaKind, size: number, color: string) => {
    switch (kind) {
      case 'comic':
        return <BookmarkIcon size={size} color={color} />;
      case 'video':
        return <CompassIcon size={size} color={color} />;
      case 'drama':
        return <FlameIcon size={size} color={color} />;
      case 'book':
      default:
        return <BookIcon size={size} color={color} />;
    }
  };

  const renderBookSourceCabin = () => {
    const isComic = sourceMediaTab === 'comic';
    const isStreamTab = sourceMediaTab === 'video' || sourceMediaTab === 'drama';
    const visual = SOURCE_MEDIA_VISUALS[sourceMediaTab];
    const mediaAccent = isObsidianTheme ? visual.darkAccent : visual.lightAccent;
    const mediaSoft = isObsidianTheme ? visual.darkSoft : visual.lightSoft;
    const mediaBorder = isObsidianTheme ? visual.darkBorder : visual.lightBorder;
    const mediaWash = isObsidianTheme ? visual.darkWash : visual.lightWash;

    const configuredInTab = bookSources.filter(
      (s) => resolveSourceMediaKind(s) === sourceMediaTab
    );
    const tabPresets = getCuratedPresetsByMediaKind(sourceMediaTab);
    const tabPresetsByUrl = new Map(
      tabPresets.map((preset) => [getSourceCatalogKey(preset), preset])
    );
    const tabProbesById: Record<string, SourceProbeResult> = {};
    for (const src of configuredInTab) {
      const hit = getPersistedAddedSourceProbe(
        src,
        tabPresetsByUrl.get(getSourceCatalogKey(src))
      );
      if (hit) tabProbesById[src.id] = hit;
    }
    const tabSpeedSorted = shouldAutoSortSourcesBySpeed(
      tabProbesById,
      hasPersistedChannelSpeedSort(sourceMediaTab)
    );
    const premiumBookKeys = new Set(
      tabPresets
        .filter((preset) => preset.bookQuality === 'premium')
        .map(getSourceCatalogKey)
    );
    const sourceKindLabel =
      sourceMediaTab === 'drama'
        ? '短剧源'
        : sourceMediaTab === 'video'
          ? '影视源'
          : sourceMediaTab === 'comic'
            ? '漫画源'
            : '书源';
    const countsByMedia: Record<BookSourceMediaKind, number> = {
      book: bookSources.filter((s) => resolveSourceMediaKind(s) === 'book').length,
      comic: bookSources.filter((s) => resolveSourceMediaKind(s) === 'comic').length,
      video: bookSources.filter((s) => resolveSourceMediaKind(s) === 'video').length,
      drama: bookSources.filter((s) => resolveSourceMediaKind(s) === 'drama').length,
    };

    const activeMatchingSource = !isStreamTab
      ? configuredInTab.find(
          (s) => s.id === activeBookSourceId && !isUnavailableCuratedSource(s)
        ) ?? null
      : null;
    const heroSource =
      activeMatchingSource ??
      (isStreamTab
        ? configuredInTab.find((s) => getVideoSourceAccess(s).canBrowse) ?? configuredInTab[0] ?? null
        : configuredInTab.find((s) => !isUnavailableCuratedSource(s)) ?? configuredInTab[0] ?? null);
    const rawSecondarySources = heroSource
      ? configuredInTab.filter((s) => s.id !== heroSource.id)
      : [];
    const secondarySources = tabSpeedSorted
      ? sortSwitchableSources(rawSecondarySources, null, tabProbesById, true)
      : rawSecondarySources;

    const buildSourceMetaLine = (source: BookSourceSummary) => {
      const host = formatSourceHostLabel(source.catalogUrl);
      const videoAccess = getVideoSourceAccess(source);
      const matchedCovers = countMatchedCoversForSource(source.id);
      const syncTime = formatBookSourceSyncTime(source.lastSyncedAt);
      const bookCount = sourceMediaTab === 'book' ? source.lastBookCount : undefined;
      const parts: string[] = [host];
      if (isStreamTab) {
        parts.push(
          videoAccess.canBrowse
            ? sourceMediaTab === 'drama'
              ? '可浏览剧单'
              : '可浏览片单'
            : '仅收藏'
        );
      } else {
        if (typeof bookCount === 'number') {
          parts.push(`${bookCount} ${visual.unit}`);
        }
        if (sourceMediaTab === 'book' && matchedCovers > 0) {
          parts.push(`书封 ${matchedCovers}`);
        }
        parts.push(syncTime ?? '尚未同步');
      }
      return parts.join(' · ');
    };

    const handleOpenCurrentMediaDestination = (targetSource?: BookSourceSummary | null) => {
      if (sourceMediaTab === 'video') {
        if (targetSource && getVideoSourceAccess(targetSource).canBrowse) {
          router.push({ pathname: '/video', params: { sourceId: targetSource.id } } as Href);
        } else {
          router.push('/video' as Href);
        }
        return;
      }
      if (sourceMediaTab === 'drama') {
        router.push('/store?channel=drama' as Href);
        return;
      }
      handleOpenOnlineLibrary();
    };

    const webHeroBgStyle =
      Platform.OS === 'web'
        ? ({
            backgroundImage: `radial-gradient(280px 180px at 8% 0%, ${mediaWash} 0%, transparent 66%)`,
          } as unknown as ViewStyle)
        : null;
    const webMarketTileBgStyle =
      Platform.OS === 'web'
        ? ({
            backgroundImage: `linear-gradient(135deg, ${mediaSoft} 0%, transparent 72%)`,
          } as unknown as ViewStyle)
        : null;
    const webPillAttr =
      Platform.OS === 'web' ? ({ dataSet: { sourcePill: '1' } } as Record<string, unknown>) : {};
    const webRowAttr =
      Platform.OS === 'web' ? ({ dataSet: { sourceRow: '1' } } as Record<string, unknown>) : {};
    const webActionAttr =
      Platform.OS === 'web' ? ({ dataSet: { sourceAction: '1' } } as Record<string, unknown>) : {};
    const webRevealAttr =
      Platform.OS === 'web' ? ({ dataSet: { sourceReveal: '1' } } as Record<string, unknown>) : {};

    return (
      <View style={styles.cabinStack}>
        {/* 1. 顶部 4 颗独立清透媒体小胶囊（去掉外层灰底轨道，与上方白滑块主导航一眼分出层级） */}
        <View
          style={[
            styles.sourceMediaChipRow,
            width < 375 && { gap: 4 },
            isWide && styles.sourceMediaChipRowWide,
          ]}
          accessibilityRole="tablist"
        >
          {SOURCE_MEDIA_ORDER.map((kind) => {
            const active = sourceMediaTab === kind;
            const kindVisual = SOURCE_MEDIA_VISUALS[kind];
            const kindAccent = isObsidianTheme ? kindVisual.darkAccent : kindVisual.lightAccent;
            const kindSoft = isObsidianTheme ? kindVisual.darkSoft : kindVisual.lightSoft;
            const kindBorder = isObsidianTheme ? kindVisual.darkBorder : kindVisual.lightBorder;
            const count = countsByMedia[kind];
            return (
              <Pressable
                key={kind}
                accessibilityRole="tab"
                accessibilityLabel={`${kindVisual.shortLabel}源，已配 ${count} 个`}
                aria-selected={active}
                onPress={() => handleSwitchSourceMediaTab(kind)}
                style={({ pressed }) => [
                  styles.sourceMediaChip,
                  width < 375 && { paddingHorizontal: 3, gap: 3 },
                  isWide && styles.sourceMediaChipWide,
                  active && {
                    backgroundColor: kindSoft,
                    borderColor: kindBorder,
                  },
                  webInputNoOutline,
                  pressed && { transform: [{ scale: 0.95 }] },
                ]}
                {...(Platform.OS === 'web'
                  ? ({
                      dataSet: {
                        sourceMediaTab: kind,
                        ...(active ? { sourceChipActive: '1' } : {}),
                      },
                    } as Record<string, unknown>)
                  : {})}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.sourceMediaChipLabel,
                    active && { color: kindAccent, fontWeight: '700' },
                  ]}
                >
                  {kindVisual.shortLabel}
                </Text>
                <View
                  key={`${kind}-${active ? 'on' : 'off'}-${count}`}
                  style={[
                    styles.sourceMediaChipCount,
                    active && { backgroundColor: kindAccent },
                  ]}
                  {...(Platform.OS === 'web' && active
                    ? ({ dataSet: { sourceCountPop: '1' } } as Record<string, unknown>)
                    : {})}
                >
                  <Text
                    style={[
                      styles.sourceMediaChipCountText,
                      active && {
                        color: isObsidianTheme ? '#081510' : '#FFFFFF',
                        fontWeight: '700',
                      },
                    ]}
                  >
                    {count}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {/* 切换媒体时的平滑淡入上浮容器 */}
        <Animated.View
          key={`source-panel-${sourceMediaTab}`}
          style={[
            styles.sourcePanelStack,
            {
              opacity: mediaSwapOpacity,
              transform: [{ translateY: mediaSwapY }],
            },
          ]}
          {...(Platform.OS === 'web'
            ? ({ dataSet: { sourcePanel: '1' } } as Record<string, unknown>)
            : {})}
        >
          {/* 2. 当前主力源冰玻 Hero 卡（含氛围光晕、流光扫过、刷新与直达入口） */}
          {heroSource ? (() => {
            const heroName = getSourceDisplayName(heroSource);
            const heroAccess = getVideoSourceAccess(heroSource);
            const heroQuality = getCuratedVideoQuality(heroSource);
            const heroPremium = premiumBookKeys.has(getSourceCatalogKey(heroSource));
            const heroRetired = isUnavailableCuratedSource(heroSource);
            const heroLimited =
              resolveSourceMediaKind(heroSource) === 'book' &&
              isChapterLimitedNovelCatalogUrl(heroSource.catalogUrl);
            const heroCanUse = !isStreamTab && !heroRetired;
            const heroIsActive = heroCanUse && heroSource.id === activeBookSourceId;
            const heroIsEditing = heroSource.id === editingBookSource?.id;
            const heroIsRefreshing = refreshingSourceId === heroSource.id;
            const heroMenuOpen = expandedSourceMenuId === heroSource.id;
            const heroNeedsActivate = !isStreamTab && heroCanUse && !heroIsActive;
            const heroCanBrowse = isStreamTab ? heroAccess.canBrowse : true;
            const heroCtaLabel = heroNeedsActivate
              ? '设为启用'
              : heroCanBrowse
                ? visual.goLabel
                : '逛市场';

            return (
              <Animated.View
                key={`hero-${heroSource.id}-${heroPulseSeq}`}
                style={[
                  styles.sourceHeroCard,
                  { borderColor: heroIsEditing ? activePalette.warmBorder : mediaBorder },
                  webHeroBgStyle,
                  { transform: [{ scale: heroSwapScale }] },
                ]}
                {...(Platform.OS === 'web'
                  ? ({
                      dataSet: {
                        sourceHero: '1',
                        ...(heroPulseSeq > 0 ? { sourceHeroSwap: '1' } : {}),
                      },
                    } as Record<string, unknown>)
                  : {})}
              >
                {/* 冰玻流光扫过层（纯装饰，不拦截事件） */}
                {Platform.OS === 'web' && !reduceMotion ? (
                  <View
                    pointerEvents="none"
                    style={styles.sourceHeroSheen}
                    {...({ dataSet: { sourceSheen: '1' } } as Record<string, unknown>)}
                  />
                ) : null}

                {/* 顶行：媒体图标 + 标题 + 主 CTA */}
                <View style={styles.sourceHeroTopRow}>
                  <View style={styles.sourceHeroIdentity}>
                    <View
                      style={[
                        styles.sourceHeroIconBox,
                        { backgroundColor: mediaSoft, borderColor: mediaBorder },
                      ]}
                    >
                      {renderMediaKindIcon(sourceMediaTab, 18, mediaAccent)}
                    </View>
                    <View style={styles.sourceHeroTitleCol}>
                      <View style={styles.sourceHeroEyebrowRow}>
                        <View
                          style={[
                            styles.sourceHeroLiveDot,
                            { backgroundColor: heroRetired ? activePalette.subtle : mediaAccent },
                          ]}
                          {...(Platform.OS === 'web' && !heroRetired
                            ? ({ dataSet: { sourceDot: '1' } } as Record<string, unknown>)
                            : {})}
                        />
                        <Text
                          style={[
                            styles.sourceHeroEyebrow,
                            { color: heroRetired ? activePalette.muted : mediaAccent },
                          ]}
                          numberOfLines={1}
                        >
                          {heroNeedsActivate
                            ? `已配${visual.shortLabel}源 · 未启用`
                            : `当前主力${visual.shortLabel}源`}
                        </Text>
                        {heroQuality ? (
                          <View style={[styles.sourceMicroPill, { backgroundColor: mediaSoft }]}>
                            <Text style={[styles.sourceMicroPillText, { color: mediaAccent }]}>
                              {heroQuality === 'premium' ? '优质' : '高清'}
                            </Text>
                          </View>
                        ) : null}
                        {(() => {
                          const badge = resolveSourceLatencyBadge(tabProbesById[heroSource.id], false);
                          if (!badge) return null;
                          return (
                            <View
                              style={[
                                badge.tone === 'offline'
                                  ? styles.neutralTinyTag
                                  : badge.tone === 'slow'
                                    ? styles.amberTinyTag
                                    : styles.sourceMicroPill,
                                badge.tone !== 'offline' && badge.tone !== 'slow'
                                  ? { backgroundColor: mediaSoft }
                                  : null,
                              ]}
                            >
                              <Text
                                style={[
                                  badge.tone === 'offline'
                                    ? styles.neutralTinyTagText
                                    : badge.tone === 'slow'
                                      ? styles.amberTinyTagText
                                      : styles.sourceMicroPillText,
                                  badge.tone !== 'offline' && badge.tone !== 'slow'
                                    ? { color: mediaAccent }
                                    : null,
                                ]}
                              >
                                {badge.label}
                              </Text>
                            </View>
                          );
                        })()}
                        {heroPremium ? <PremiumSourceBadge /> : null}
                        {heroRetired ? (
                          <View style={styles.neutralTinyTag}>
                            <Text style={styles.neutralTinyTagText}>
                              {heroLimited ? '已下架' : '当前端不可用'}
                            </Text>
                          </View>
                        ) : null}
                        {heroAccess.adult || isAdultCuratedSource(heroSource) ? (
                          <View style={styles.amberTinyTag}>
                            <Text style={styles.amberTinyTagText}>18+</Text>
                          </View>
                        ) : null}
                        {heroIsEditing ? (
                          <View style={styles.dawnTinyTag}>
                            <Text style={styles.dawnTinyTagText}>编辑中</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text
                        style={styles.sourceHeroName}
                        numberOfLines={2}
                        ellipsizeMode="tail"
                      >
                        {heroName}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    onPress={() => {
                      if (heroNeedsActivate) {
                        void handleActivateBookSource(heroSource);
                      } else if (heroCanBrowse) {
                        handleOpenCurrentMediaDestination(heroSource);
                      } else {
                        setPresetCategoryFilter('all');
                        setPresetSearchQuery('');
                        setSourceMarketOpen(true);
                      }
                    }}
                    hitSlop={resolveTouchHitSlop(36)}
                    accessibilityRole="button"
                    accessibilityLabel={heroCtaLabel}
                    style={({ pressed }) => [
                      styles.sourceHeroCtaPill,
                      pressed && { transform: [{ scale: 0.95 }] },
                    ]}
                    {...webPillAttr}
                  >
                    <Text style={styles.sourceHeroCtaText}>{heroCtaLabel}</Text>
                    <ChevronIcon
                      size={13}
                      color={isObsidianTheme ? '#081510' : '#FFFFFF'}
                    />
                  </Pressable>
                </View>

                {/* 底栏：清爽域名摘要 + 刷新与更多 */}
                <View style={styles.sourceHeroFooter}>
                  <View style={styles.sourceHeroMetaWrap}>
                    <Text
                      style={styles.sourceHeroMetaText}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                    >
                      {buildSourceMetaLine(heroSource)}
                    </Text>
                    {heroSource.hasSecret ? (
                      <View style={styles.pineTinyTag}>
                        <Text style={styles.pineTinyTagText}>已存密钥</Text>
                      </View>
                    ) : heroSource.authType !== 'none' ? (
                      <View style={styles.amberTinyTag}>
                        <Text style={styles.amberTinyTagText}>未填密钥</Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.sourceHeroFooterActions}>
                    {heroCanUse ? (
                      <Pressable
                        onPress={() => void handleRefreshBookSourceCatalog(heroSource)}
                        disabled={heroIsRefreshing || bookSourceLoading}
                        hitSlop={resolveTouchHitSlop(32)}
                        accessibilityRole="button"
                        accessibilityLabel={`刷新 ${heroName} 目录`}
                        style={({ pressed }) => [
                          styles.sourceMiniGlassBtn,
                          pressed && { transform: [{ scale: 0.95 }] },
                        ]}
                        {...webPillAttr}
                      >
                        <Animated.View
                          style={
                            heroIsRefreshing && Platform.OS !== 'web'
                              ? { transform: [{ rotate: refreshSpinRotate }] }
                              : undefined
                          }
                          {...(Platform.OS === 'web' && heroIsRefreshing
                            ? ({ dataSet: { sourceSpin: '1' } } as Record<string, unknown>)
                            : {})}
                        >
                          <RefreshIcon size={12} color={iconPineColor} />
                        </Animated.View>
                        <Text style={styles.sourceMiniGlassBtnText}>
                          {heroIsRefreshing ? '刷新中' : '刷新'}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Pressable
                      onPress={() =>
                        setExpandedSourceMenuId((prev) =>
                          prev === heroSource.id ? null : heroSource.id
                        )
                      }
                      hitSlop={resolveTouchHitSlop(32)}
                      accessibilityRole="button"
                      accessibilityLabel={`更多操作：${heroName}`}
                      aria-expanded={heroMenuOpen}
                      style={({ pressed }) => [
                        styles.sourceMoreBtn,
                        heroMenuOpen && {
                          backgroundColor: mediaSoft,
                          borderColor: mediaBorder,
                        },
                        pressed && { transform: [{ scale: 0.94 }] },
                      ]}
                      {...webPillAttr}
                    >
                      <Text
                        style={[
                          styles.sourceMoreBtnDots,
                          heroMenuOpen && { color: mediaAccent },
                        ]}
                      >
                        ···
                      </Text>
                    </Pressable>
                  </View>
                </View>

                {/* 展开快捷抽屉：完整 URL + 鉴权 + 编辑/移除（避免赤裸红按钮误触） */}
                {heroMenuOpen ? (
                  <View style={styles.sourceDrawer} {...webRevealAttr}>
                    <View style={styles.sourceDrawerUrlCol}>
                      <View style={styles.sourceDrawerBadgeRow}>
                        <View style={styles.neutralTinyTag}>
                          <Text style={styles.neutralTinyTagText}>
                            {getBookSourceAuthBadgeLabel(heroSource.authType)}
                          </Text>
                        </View>
                        <Text
                          style={styles.sourceDrawerUrlText}
                          numberOfLines={1}
                          ellipsizeMode="middle"
                        >
                          {heroSource.catalogUrl}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.sourceDrawerBtnRow}>
                      <Pressable
                        onPress={() => handleSelectBookSourceForEdit(heroSource)}
                        hitSlop={resolveTouchHitSlop(32)}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.sourceDrawerActionBtn,
                          heroIsEditing && styles.xsWarmBtn,
                          pressed && { opacity: 0.78 },
                        ]}
                      >
                        <Text
                          style={[
                            styles.sourceDrawerActionText,
                            heroIsEditing && styles.xsWarmBtnText,
                          ]}
                        >
                          {heroIsEditing ? '正在编辑' : '编辑'}
                        </Text>
                      </Pressable>
                      <Pressable
                        onPress={() => setDeleteTargetBookSource(heroSource)}
                        hitSlop={resolveTouchHitSlop(32)}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.sourceDrawerDangerBtn,
                          pressed && { opacity: 0.78 },
                        ]}
                      >
                        <Text style={styles.sourceDrawerDangerText}>移除</Text>
                      </Pressable>
                    </View>
                  </View>
                ) : null}
              </Animated.View>
            );
          })() : (
            /* 当前类目暂无已配源时的清透冰玻引导卡 */
            <View
              style={[
                styles.sourceEmptyHeroCard,
                { borderColor: mediaBorder },
                webHeroBgStyle,
              ]}
              {...(Platform.OS === 'web'
                ? ({ dataSet: { sourceHero: '1' } } as Record<string, unknown>)
                : {})}
            >
              <View
                style={[
                  styles.sourceEmptyIconBox,
                  { backgroundColor: mediaSoft, borderColor: mediaBorder },
                ]}
              >
                {renderMediaKindIcon(sourceMediaTab, 20, mediaAccent)}
              </View>
              <Text style={styles.sourceEmptyTitle}>
                还没有配置{visual.shortLabel}源
              </Text>
              <Text style={styles.sourceEmptySub}>{visual.emptySubtitle}</Text>
              <Pressable
                onPress={() => {
                  setPresetCategoryFilter('all');
                  setPresetSearchQuery('');
                  setSourceMarketOpen(true);
                }}
                hitSlop={resolveTouchHitSlop(40)}
                accessibilityRole="button"
                accessibilityLabel={`打开精选${visual.shortLabel}源市场`}
                style={({ pressed }) => [
                  styles.sourceEmptyCtaBtn,
                  pressed && { transform: [{ scale: 0.96 }] },
                ]}
                {...webPillAttr}
              >
                <SparkIcon
                  size={14}
                  color={isObsidianTheme ? '#081510' : '#FFFFFF'}
                />
                <Text style={styles.sourceEmptyCtaText}>
                  {isComic
                    ? '去精选漫画市场'
                    : `去精选${visual.shortLabel}市场（${tabPresets.length} 个）`}
                </Text>
              </Pressable>
            </View>
          )}

          {/* 3. 备用 / 其余源精简冰玻列表卡 */}
          {secondarySources.length > 0 ? (
            <View style={styles.sourceSecondaryCard}>
              <View style={styles.sourceSecondaryHead}>
                <Text style={styles.sourceSecondaryTitle}>
                  {isStreamTab
                    ? `更多${visual.shortLabel}源（${secondarySources.length}）`
                    : `备用${visual.shortLabel}源（${secondarySources.length}）`}
                </Text>
                <Text style={styles.sourceSecondaryHint}>
                  {tabSpeedSorted
                    ? '已按测速快慢排序'
                    : isStreamTab
                      ? '点「看片单」直达'
                      : '点「切换」即刻生效'}
                </Text>
              </View>

              <View style={styles.sourceSecondaryList}>
                {secondarySources.map((source) => {
                  const sourceName = getSourceDisplayName(source);
                  const videoAccess = getVideoSourceAccess(source);
                  const quality = getCuratedVideoQuality(source);
                  const isPremiumBook = premiumBookKeys.has(getSourceCatalogKey(source));
                  const isRetired = isUnavailableCuratedSource(source);
                  const isChapterLimited =
                    resolveSourceMediaKind(source) === 'book' &&
                    isChapterLimitedNovelCatalogUrl(source.catalogUrl);
                  const canUseBookSource = !isStreamTab && !isRetired;
                  const isEditing = source.id === editingBookSource?.id;
                  const isRefreshing = refreshingSourceId === source.id;
                  const menuOpen = expandedSourceMenuId === source.id;

                  return (
                    <View
                      key={source.id}
                      style={[
                        styles.sourceSecondaryRow,
                        isEditing && { borderColor: activePalette.warmBorder },
                      ]}
                      {...webRowAttr}
                    >
                      <View style={styles.sourceSecondaryRowMain}>
                        <Pressable
                          onPress={() =>
                            setExpandedSourceMenuId((prev) =>
                              prev === source.id ? null : source.id
                            )
                          }
                          accessibilityRole="button"
                          accessibilityLabel={`展开 ${sourceName} 详情与操作`}
                          style={styles.sourceSecondaryCopy}
                        >
                          <View style={styles.sourceSecondaryNameRow}>
                            <Text
                              style={styles.sourceSecondaryName}
                              numberOfLines={1}
                              ellipsizeMode="tail"
                            >
                              {sourceName}
                            </Text>
                            {quality ? (
                              <View style={[styles.sourceMicroPill, { backgroundColor: mediaSoft }]}>
                                <Text style={[styles.sourceMicroPillText, { color: mediaAccent }]}>
                                  {quality === 'premium' ? '优质' : '高清'}
                                </Text>
                              </View>
                            ) : null}
                            {(() => {
                              const badge = resolveSourceLatencyBadge(tabProbesById[source.id], false);
                              if (!badge) return null;
                              return (
                                <View
                                  style={[
                                    badge.tone === 'offline'
                                      ? styles.neutralTinyTag
                                      : badge.tone === 'slow'
                                        ? styles.amberTinyTag
                                        : styles.sourceMicroPill,
                                    badge.tone !== 'offline' && badge.tone !== 'slow'
                                      ? { backgroundColor: mediaSoft }
                                      : null,
                                  ]}
                                >
                                  <Text
                                    style={[
                                      badge.tone === 'offline'
                                        ? styles.neutralTinyTagText
                                        : badge.tone === 'slow'
                                          ? styles.amberTinyTagText
                                          : styles.sourceMicroPillText,
                                      badge.tone !== 'offline' && badge.tone !== 'slow'
                                        ? { color: mediaAccent }
                                        : null,
                                    ]}
                                  >
                                    {badge.label}
                                  </Text>
                                </View>
                              );
                            })()}
                            {isPremiumBook ? <PremiumSourceBadge /> : null}
                            {isRetired ? (
                              <View style={styles.neutralTinyTag}>
                                <Text style={styles.neutralTinyTagText}>
                                  {isChapterLimited ? '已下架' : '不可用'}
                                </Text>
                              </View>
                            ) : null}
                            {videoAccess.adult || isAdultCuratedSource(source) ? (
                              <View style={styles.amberTinyTag}>
                                <Text style={styles.amberTinyTagText}>18+</Text>
                              </View>
                            ) : null}
                            {isEditing ? (
                              <View style={styles.dawnTinyTag}>
                                <Text style={styles.dawnTinyTagText}>编辑中</Text>
                              </View>
                            ) : null}
                          </View>
                          <Text
                            style={styles.sourceSecondarySub}
                            numberOfLines={1}
                            ellipsizeMode="tail"
                          >
                            {buildSourceMetaLine(source)}
                          </Text>
                        </Pressable>

                        <View style={styles.sourceSecondaryRowActions}>
                          {videoAccess.canBrowse ? (
                            <Pressable
                              onPress={() =>
                                router.push({
                                  pathname: '/video',
                                  params: { sourceId: source.id },
                                } as Href)
                              }
                              hitSlop={resolveTouchHitSlop(34)}
                              accessibilityRole="button"
                              accessibilityLabel={`浏览 ${sourceName} 的片单`}
                              style={({ pressed }) => [
                                styles.sourceSwitchPill,
                                { backgroundColor: mediaSoft, borderColor: mediaBorder },
                                pressed && { transform: [{ scale: 0.95 }] },
                              ]}
                              {...webPillAttr}
                            >
                              <Text style={[styles.sourceSwitchPillText, { color: mediaAccent }]}>
                                看片单
                              </Text>
                            </Pressable>
                          ) : canUseBookSource ? (
                            <Pressable
                              onPress={() => void handleActivateBookSource(source)}
                              hitSlop={resolveTouchHitSlop(34)}
                              accessibilityRole="button"
                              accessibilityLabel={`切换并启用 ${sourceName}`}
                              style={({ pressed }) => [
                                styles.sourceSwitchPill,
                                { backgroundColor: mediaSoft, borderColor: mediaBorder },
                                pressed && { transform: [{ scale: 0.95 }] },
                              ]}
                              {...webPillAttr}
                            >
                              <Text style={[styles.sourceSwitchPillText, { color: mediaAccent }]}>
                                切换
                              </Text>
                            </Pressable>
                          ) : null}
                          <Pressable
                            onPress={() =>
                              setExpandedSourceMenuId((prev) =>
                                prev === source.id ? null : source.id
                              )
                            }
                            hitSlop={resolveTouchHitSlop(32)}
                            accessibilityRole="button"
                            accessibilityLabel={`更多操作：${sourceName}`}
                            aria-expanded={menuOpen}
                            style={({ pressed }) => [
                              styles.sourceMoreBtn,
                              menuOpen && {
                                backgroundColor: mediaSoft,
                                borderColor: mediaBorder,
                              },
                              pressed && { transform: [{ scale: 0.94 }] },
                            ]}
                            {...webPillAttr}
                          >
                            <Text
                              style={[
                                styles.sourceMoreBtnDots,
                                menuOpen && { color: mediaAccent },
                              ]}
                            >
                              ···
                            </Text>
                          </Pressable>
                        </View>
                      </View>

                      {menuOpen ? (
                        <View style={styles.sourceDrawer} {...webRevealAttr}>
                          <View style={styles.sourceDrawerUrlCol}>
                            <View style={styles.sourceDrawerBadgeRow}>
                              <View style={styles.neutralTinyTag}>
                                <Text style={styles.neutralTinyTagText}>
                                  {getBookSourceAuthBadgeLabel(source.authType)}
                                </Text>
                              </View>
                              <Text
                                style={styles.sourceDrawerUrlText}
                                numberOfLines={1}
                                ellipsizeMode="middle"
                              >
                                {source.catalogUrl}
                              </Text>
                            </View>
                          </View>
                          <View style={styles.sourceDrawerBtnRow}>
                            {canUseBookSource ? (
                              <Pressable
                                onPress={() => void handleRefreshBookSourceCatalog(source)}
                                disabled={isRefreshing || bookSourceLoading}
                                hitSlop={resolveTouchHitSlop(32)}
                                accessibilityRole="button"
                                style={({ pressed }) => [
                                  styles.sourceDrawerActionBtn,
                                  pressed && { opacity: 0.78 },
                                ]}
                              >
                                <Animated.View
                                  style={
                                    isRefreshing && Platform.OS !== 'web'
                                      ? { transform: [{ rotate: refreshSpinRotate }] }
                                      : undefined
                                  }
                                  {...(Platform.OS === 'web' && isRefreshing
                                    ? ({ dataSet: { sourceSpin: '1' } } as Record<string, unknown>)
                                    : {})}
                                >
                                  <RefreshIcon size={11} color={iconPineColor} />
                                </Animated.View>
                                <Text style={styles.sourceDrawerActionText}>
                                  {isRefreshing ? '刷新中' : '刷新'}
                                </Text>
                              </Pressable>
                            ) : null}
                            <Pressable
                              onPress={() => handleSelectBookSourceForEdit(source)}
                              hitSlop={resolveTouchHitSlop(32)}
                              accessibilityRole="button"
                              style={({ pressed }) => [
                                styles.sourceDrawerActionBtn,
                                isEditing && styles.xsWarmBtn,
                                pressed && { opacity: 0.78 },
                              ]}
                            >
                              <Text
                                style={[
                                  styles.sourceDrawerActionText,
                                  isEditing && styles.xsWarmBtnText,
                                ]}
                              >
                                {isEditing ? '正在编辑' : '编辑'}
                              </Text>
                            </Pressable>
                            <Pressable
                              onPress={() => setDeleteTargetBookSource(source)}
                              hitSlop={resolveTouchHitSlop(32)}
                              accessibilityRole="button"
                              style={({ pressed }) => [
                                styles.sourceDrawerDangerBtn,
                                pressed && { opacity: 0.78 },
                              ]}
                            >
                              <Text style={styles.sourceDrawerDangerText}>删除</Text>
                            </Pressable>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </View>
          ) : null}

          {/* 4. 底部双拼轻动作冰玻卡（精选源市场 + 自定义 / NAS） */}
          <View style={styles.sourceActionGrid}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isComic
                  ? '打开精选漫画源市场'
                  : sourceMediaTab === 'drama'
                    ? `打开精选短剧源市场（共 ${tabPresets.length} 个）`
                    : sourceMediaTab === 'video'
                      ? `打开精选影视源市场（共 ${tabPresets.length} 个）`
                      : `打开精选书籍源市场（共 ${tabPresets.length} 个）`
              }
              onPress={() => {
                setPresetCategoryFilter('all');
                setPresetSearchQuery('');
                setSourceMarketOpen(true);
              }}
              style={({ pressed }) => [
                styles.sourceActionTile,
                { borderColor: mediaBorder },
                webMarketTileBgStyle,
                pressed && { transform: [{ scale: 0.975 }] },
              ]}
              {...webActionAttr}
            >
              <View style={styles.sourceActionTileTop}>
                <View
                  style={[
                    styles.sourceActionIconBadge,
                    { backgroundColor: mediaSoft },
                  ]}
                >
                  <SparkIcon size={15} color={mediaAccent} />
                </View>
                <View style={styles.sourceActionCountPill}>
                  <Text style={[styles.sourceActionCountText, { color: mediaAccent }]}>
                    {isComic ? '双模精选' : `${tabPresets.length} 精选`}
                  </Text>
                </View>
              </View>
              <View style={styles.sourceActionCopy}>
                <Text style={styles.sourceActionTitle} numberOfLines={1}>
                  精选源市场
                </Text>
                <Text style={styles.sourceActionSub} numberOfLines={1}>
                  {visual.marketSubtitle}
                </Text>
              </View>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                customSourceFormOpen || editingBookSource
                  ? '收起自定义添加表单'
                  : '展开手动添加自定义源表单'
              }
              onPress={() => {
                if (customSourceFormOpen && editingBookSource) {
                  handleStartNewBookSource();
                  setCustomSourceFormOpen(false);
                } else {
                  setCustomSourceFormOpen((v) => !v);
                }
              }}
              style={({ pressed }) => [
                styles.sourceActionTile,
                (customSourceFormOpen || Boolean(editingBookSource)) && {
                  borderColor: mediaBorder,
                },
                pressed && { transform: [{ scale: 0.975 }] },
              ]}
              {...webActionAttr}
            >
              <View style={styles.sourceActionTileTop}>
                <View style={styles.sourceActionIconNeutral}>
                  <PlusIcon
                    size={15}
                    color={
                      customSourceFormOpen || editingBookSource
                        ? mediaAccent
                        : activePalette.ink
                    }
                  />
                </View>
                <Text
                  style={[
                    styles.sourceActionToggleText,
                    (customSourceFormOpen || editingBookSource) && {
                      color: mediaAccent,
                    },
                  ]}
                >
                  {editingBookSource
                    ? '编辑中'
                    : customSourceFormOpen
                      ? '收起 ▴'
                      : '展开 ▾'}
                </Text>
              </View>
              <View style={styles.sourceActionCopy}>
                <Text style={styles.sourceActionTitle} numberOfLines={1}>
                  {editingBookSource
                    ? editingBookSource.name
                    : '自定义 / NAS'}
                </Text>
                <Text style={styles.sourceActionSub} numberOfLines={1}>
                  {visual.customSubtitle}
                </Text>
              </View>
            </Pressable>
          </View>

          {/* 5. 添加 / 编辑自定义源冰玻表单（默认折叠，点击「自定义 / NAS」或「编辑」平滑展开） */}
          {customSourceFormOpen || Boolean(editingBookSource) ? (
            <View style={styles.sourceFormGlassCard} {...webRevealAttr}>

        <View style={styles.bookSourceFormHead}>
          <Text style={styles.bookSourceFormTitle}>
            {editingBookSource
              ? `编辑${sourceKindLabel}：${editingBookSource.name}`
              : `自定义添加${sourceKindLabel}`}
          </Text>
          {editingBookSource ? (
            <GhostButton
              label={`新建${sourceKindLabel}`}
              tone="warm"
              icon={<PlusIcon size={12} color={activePalette.warmDeep} />}
              onPress={() => handleStartNewBookSource()}
            />
          ) : (
            <Text style={styles.fieldHintMuted}>
              {sourceMediaTab === 'comic'
                ? '支持 OPDS / MangaDex API / RSS / Komga / Kavita'
                : isStreamTab
                  ? '播放适配公开 MacCMS JSON 中的直连线路'
                  : '支持 catalog.json / OPDS 1.2 & 2.0 / Atom'}
            </Text>
          )}
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>{sourceKindLabel}名称</Text>
          <TextInput
            value={bookSourceName}
            accessibilityLabel={`${sourceKindLabel}名称`}
            onChangeText={(text) => {
              setBookSourceName(text);
              clearBookSourceTestStatus();
            }}
            autoCorrect={false}
            placeholder={sourceMediaTab === 'drama' ? '我的短剧源' : sourceMediaTab === 'video' ? '我的影视源' : '我的在线书架'}
            placeholderTextColor={activePalette.subtle}
            style={[styles.textInput, webInputNoOutline]}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>{sourceKindLabel}目录地址</Text>
          <TextInput
            value={bookSourceUrl}
            accessibilityLabel={`${sourceKindLabel}目录地址`}
            onChangeText={(text) => {
              setBookSourceUrl(text);
              setBookSourceSecretDraft('');
              setShowBookSourceSecret(false);
              clearBookSourceTestStatus();
            }}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder={isStreamTab
              ? 'https://example.com/api.php/provide/vod/'
              : 'https://books.example.com/catalog.json 或 .../opds'}
            placeholderTextColor={activePalette.subtle}
            style={[styles.textInput, styles.monoInput, webInputNoOutline]}
          />
        </View>

        <View style={styles.formField}>
          <Text style={styles.formLabel}>鉴权方式</Text>
          <View style={styles.authChipWrap}>
            {BOOK_SOURCE_AUTH_OPTIONS.map((opt) => {
              const active = bookSourceAuthType === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  onPress={() => {
                    if (bookSourceAuthType !== opt.value) {
                      setBookSourceAuthType(opt.value);
                      setBookSourceSecretDraft('');
                      setShowBookSourceSecret(false);
                      clearBookSourceTestStatus();
                    }
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={({ pressed }) => [
                    styles.authChip,
                    active && styles.authChipActive,
                    pressed && { transform: [{ scale: 0.97 }] },
                  ]}
                >
                  <Text
                    style={[
                      styles.authChipText,
                      active && styles.authChipTextActive,
                    ]}
                  >
                    {opt.chipLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {bookSourceAuthType === 'basic' ? (
          <View style={styles.formField}>
            <Text style={styles.formLabel}>用户名</Text>
            <TextInput
              value={bookSourceUsername}
              accessibilityLabel="书源用户名"
              onChangeText={(text) => {
                setBookSourceUsername(text);
                setBookSourceSecretDraft('');
                setShowBookSourceSecret(false);
                clearBookSourceTestStatus();
              }}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="例如 reader 或 NAS / WebDAV 账号"
              placeholderTextColor={activePalette.subtle}
              style={[styles.textInput, webInputNoOutline]}
            />
          </View>
        ) : null}

        {bookSourceCredentialWillReset ? (
          <View
            accessibilityRole="alert"
            style={styles.bookSourceSecurityAlertBox}
          >
            <View style={styles.bookSourceSecurityAlertHead}>
              <LockIcon size={13} color="#9A5416" />
              <Text style={styles.bookSourceSecurityAlertTitle}>
                访问凭证安全提醒
              </Text>
            </View>
            <Text style={styles.bookSourceSecurityAlertText}>
              保存新的站点、账号或鉴权方式时会清除旧凭证。如需验证，请先填写对应的新凭证。
            </Text>
          </View>
        ) : null}

        {showPublicNoAuthPrivacyHint ? (
          <View
            accessibilityRole="text"
            style={styles.bookSourcePublicPrivacyBox}
          >
            <View style={styles.bookSourceSecurityAlertHead}>
              <ShieldIcon size={13} color={iconPineColor} />
              <Text style={styles.bookSourcePublicPrivacyTitle}>
                公网免鉴权隐私提示
              </Text>
            </View>
            <Text style={styles.bookSourcePublicPrivacyText}>
              此目录可公开访问，请勿存放个人资料或未经授权的书籍。
            </Text>
          </View>
        ) : null}

        {bookSourceAuthType !== 'none' ? (
          <View style={styles.formField}>
            <View style={styles.keyLabelRow}>
              <Text style={styles.formLabel}>
                {bookSourceAuthType === 'basic' ? '访问密码' : '访问 Token'}（{secretLocation}）
              </Text>
              {editingBookSource &&
              editingBookSource.hasSecret &&
              !bookSourceCredentialWillReset ? (
                <Badge
                  label="已存密钥"
                  tone="sage"
                  icon={<LockIcon size={12} color={iconPineColor} />}
                />
              ) : null}
            </View>
            <View style={styles.keyInputRow}>
              <TextInput
                value={bookSourceSecretDraft}
                autoComplete="off" textContentType="none" importantForAutofill="noExcludeDescendants"
                accessibilityLabel="书源访问凭证"
                onChangeText={(text) => {
                  setBookSourceSecretDraft(text);
                  clearBookSourceTestStatus();
                }}
                secureTextEntry={!showBookSourceSecret}
                autoCapitalize="none"
                autoCorrect={false}
                placeholder={
                  bookSourceCredentialWillReset
                    ? '请重新输入新 Token/密码'
                    : editingBookSource && editingBookSource.hasSecret
                      ? '留空保持已存密钥不变'
                      : bookSourceAuthType === 'basic'
                        ? '输入 Basic 鉴权密码'
                        : '输入 Bearer Token（如 hf_•••）'
                }
                placeholderTextColor={activePalette.subtle}
                style={[
                  styles.textInput,
                  styles.monoInput,
                  styles.keyInputFlex,
                  webInputNoOutline,
                ]}
              />
              <Pressable
                onPress={() => setShowBookSourceSecret((prev) => !prev)}
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.toggleKeyBtn,
                  pressed && { opacity: 0.72 },
                ]}
              >
                <Text style={styles.toggleKeyText}>
                  {showBookSourceSecret ? '隐藏' : '显示'}
                </Text>
              </Pressable>
            </View>
            {editingBookSource && editingBookSource.hasSecret ? (
              <View style={styles.clearKeyRow}>
                <GhostButton
                  label={
                    clearingBookSourceSecret ? '正在清除密钥…' : '清除密钥'
                  }
                  tone="neutral"
                  disabled={
                    clearingBookSourceSecret ||
                    savingBookSource ||
                    testingBookSource
                  }
                  onPress={() => void handleClearBookSourceSecret()}
                />
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={styles.actionRow}>
          {sourceMediaTab === 'book' || sourceMediaTab === 'comic' ? (
            <Pressable
              onPress={() => void handleTestBookSource()}
              disabled={
                testingBookSource || savingBookSource || clearingBookSourceSecret
              }
              accessibilityRole="button"
              style={({ pressed }) => [
                styles.silkBtn,
                styles.flex1,
                (testingBookSource ||
                  savingBookSource ||
                  clearingBookSourceSecret) &&
                  styles.btnDisabled,
                pressed && { transform: [{ scale: 0.97 }] },
              ]}
            >
              <Text style={styles.silkBtnText}>
                {testingBookSource ? '测试中…' : '测试连接'}
              </Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => void handleSaveBookSource()}
            disabled={
              testingBookSource || savingBookSource || clearingBookSourceSecret
            }
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.pineBtn,
              styles.flex1,
              (testingBookSource ||
                savingBookSource ||
                clearingBookSourceSecret) &&
                styles.btnDisabled,
              pressed && { transform: [{ scale: 0.97 }] },
            ]}
          >
            <Text style={styles.pineBtnText}>
              {savingBookSource
                ? '保存中…'
                : sourceMediaTab === 'comic'
                  ? '保存漫画源'
                  : sourceMediaTab === 'drama'
                    ? '保存短剧源'
                    : sourceMediaTab === 'video'
                      ? '保存影视源'
                      : '保存书源'}
            </Text>
          </Pressable>
        </View>

        {visibleBookSourceTestResult && bookSourceTestBannerText ? (
          <View
            accessibilityLiveRegion="polite"
            style={[
              styles.probeBanner,
              visibleBookSourceTestResult.ok
                ? styles.probeBannerOk
                : styles.probeBannerErr,
            ]}
          >
            <Text
              style={[
                styles.probeText,
                visibleBookSourceTestResult.ok
                  ? styles.probeTextOk
                  : styles.probeTextErr,
              ]}
            >
              {bookSourceTestBannerText}
            </Text>
          </View>
        ) : null}

        {visibleBookSourceError ? (
          <View
            accessibilityRole="alert"
            style={[styles.probeBanner, styles.probeBannerErr]}
          >
            <Text style={[styles.probeText, styles.probeTextErr]}>
              {visibleBookSourceError}
            </Text>
          </View>
        ) : null}

        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>
            {sourceMediaTab === 'comic'
              ? '漫画主源已支持双模阅读（国漫/韩漫无间隙条漫 + 日漫右→左单双页对开），兼容 MangaDex、Pepper&Carrot、RSS 条漫与 Komga / Kavita CBZ。'
              : isStreamTab
                ? '支持公开 MacCMS 目录中的 MP4 和 HLS 直连线路。其他格式可以收藏。'
                : '支持晴语 catalog.json、标准 OPDS 1.2/2.0 与 arXiv Atom PDF 流。仅添加有权使用的内容，访问凭证不写入备份。'}
          </Text>
        </View>
            </View>
          ) : null}
        </Animated.View>
      </View>
    );
  };

  // ---- 舱 3：备份（方案 A · 朝霞冰透数据金库 + 隐私安全分组） ----
  const renderBackupCabin = () => (
    <View style={styles.cabinStack}>
      <SettingsDataVaultCard
        knowledgeCount={knowledgeItems.length}
        careProfileCount={careProfiles.length}
        voiceCount={voiceSessions.filter(hasCallContent).length}
        readingStats={{
          books: currentReadingStats.books,
          bookmarks: currentReadingStats.bookmarks,
          notes: currentReadingStats.notes,
          favorites: currentReadingStats.favorites,
          interests: currentInterestsCount,
          covers: currentBookCoversCount,
        }}
        audioCounts={currentBackupAudioCounts}
        includeRecordings={includeRecordings}
        recordingChoice={recordingChoice}
        audioSizeHint={audioSizeHint}
        audioSwitchDisabled={exporting || writingBackup || exportOpen}
        onToggleIncludeRecordings={setIncludeRecordings}
        comicOptions={hasLocalComics ? { include: includeComicAssets, onChange: setIncludeComicAssets } : undefined}
        privacyNotice={
          includeRecordings ? BACKUP_AUDIO_PRIVACY_REMINDER : LIGHT_BACKUP_NOTICE
        }
        onExportBackup={() => void handleOpenExport()}
        onImportBackup={() => {
          importRawJsonRef.current = '';
          setImportInputKey((k) => k + 1);
          setImportSelectedFileMeta(null);
          setImportError(null);
          setImportIssues([]);
          setImportPreview(null);
          setImportOpen(true);
        }}
      />
      <DataPrivacy onCleared={() => {
        setExportResult(null);
        setImportPreview(null);
        setImportSelectedFileMeta(null);
        importRawJsonRef.current = '';
        setImportIssues([]);
        setImportError(null);
      }}/>
    </View>
  );

  const marketKind = sourceMediaTab;
  const marketPresets = useMemo(() => getCuratedPresetsByMediaKind(marketKind), [marketKind]);
  const marketGrouped = useMemo(() => groupCuratedPresets(marketPresets), [marketPresets]);
  const marketFiltered = marketPresets.filter((preset) =>
    (presetCategoryFilter === 'all' || preset.categoryId === presetCategoryFilter) &&
    matchesCuratedSourceQuery(preset, presetSearchQuery)
  );
  const { sparkle: marketSparkle, sparkleId: marketSparkleId } = usePremiumSourcePulse(
    marketFiltered.find((preset) => preset.bookQuality === 'premium')?.id,
    sourceMarketOpen && marketKind === 'book',
    reduceMotion,
    presetCategoryFilter,
  );
  const marketSourcesByKey = useMemo(() => new Map(bookSources.map((source) => [getSourceCatalogKey(source), source])), [bookSources]);
  const marketEnvDefault = resolveEnvDefaultBookSource();
  const marketError = sourceMarketError?.preset.mediaKind === marketKind ? sourceMarketError : null;

  return (
    <View
      style={[
        styles.root,
        { backgroundColor: activePalette.canvas },
        Platform.OS === 'web'
          ? ({
              backgroundImage: activePalette.preset !== 'classic' ? 'none' : isObsidianTheme
                ? 'linear-gradient(180deg, #0A0B0E 0%, #0D1017 52%, #090B0F 100%)'
                : 'linear-gradient(180deg, #FBF8F3 0%, #F7F3EC 48%, #FAF7F2 100%)',
            } as unknown as ViewStyle)
          : null,
      ]}
    >
      {/* 朝霞柔光 / 暗夜琉璃氛围层 */}
      {Platform.OS === 'web' ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundImage: activePalette.preset !== 'classic' ? pageGlow(activePalette) : isObsidianTheme
                ? 'radial-gradient(280px 210px at 88% 8%, rgba(76, 224, 168, 0.14), transparent 72%), radial-gradient(260px 200px at 10% 18%, rgba(90, 152, 255, 0.12), transparent 74%)'
                : 'radial-gradient(240px 190px at 88% 6%, rgba(246, 178, 134, 0.24), transparent 72%), radial-gradient(220px 180px at 10% 18%, rgba(169, 211, 192, 0.22), transparent 74%), radial-gradient(260px 220px at 50% 96%, rgba(242, 198, 166, 0.14), transparent 76%)',
            } as unknown as ViewStyle,
          ]}
        />
      ) : null}

      <Animated.View
        style={[
          styles.viewportLayer,
          {
            transform: [
              { scale: depthScale },
              { translateY: depthTranslateY },
            ],
          },
        ]}
      >
        <SafeAreaView
          edges={['top', 'bottom', 'left', 'right']}
          style={[
            styles.safeRoot,
            isWide && styles.safeRootWide,
          ]}
        >
          {/* 顶部丝绸导航栏 */}
          <View style={[styles.topBar, isWide && { paddingHorizontal: horizontalPadding }]}>
            <View style={styles.topBarLeft}>
              <Pressable
                onPress={handleBack}
                accessibilityRole="button"
                accessibilityLabel="返回上一页"
                style={({ pressed }) => [
                  styles.circleBackBtn,
                  pressed && { transform: [{ scale: 0.92 }] },
                ]}
              >
                <BackIcon size={18} color={activePalette.ink} />
              </Pressable>
              <View style={{ flexShrink: 1, minWidth: 0 }}>
                <Text style={styles.pageTitle} numberOfLines={1} adjustsFontSizeToFit accessibilityRole="header">
                  设置与数据
                </Text>
                {width < 492 && topPillLabel ? (
                  <Text style={{ fontSize: 12, lineHeight: 17, color: isCurrentServiceConfigured ? activePalette.pine : activePalette.muted }}
                    numberOfLines={1}>{topPillLabel}</Text>
                ) : null}
              </View>
            </View>
            {!isWide && <AppearanceButton compact />}
            {(isWide || width >= 492) && topPillLabel ? <View
              style={[
                styles.topStatusPill,
                isCurrentServiceConfigured
                  ? styles.topStatusPillPine
                  : styles.topStatusPillMuted,
              ]}
            >
              <Animated.View
                style={[
                  styles.topStatusDot,
                  {
                    backgroundColor: isCurrentServiceConfigured ? activePalette.pine : activePalette.subtle,
                    opacity: isCurrentServiceConfigured ? pulseAnim : 0.75,
                  },
                ]}
              />
              <Text
                style={[
                  styles.topStatusText,
                  isCurrentServiceConfigured
                    ? styles.topStatusTextPine
                    : styles.topStatusTextMuted,
                ]}
              >
                {topPillLabel}
              </Text>
            </View> : null}
          </View>

          {/* 窄屏：顶部 4 舱弹性分段控制器；宽屏（>=840px）：AntD / M3 左侧分类导航 + 右侧内容面板 */}
          {!isWide ? (
            <View style={styles.segWrap}>
              <View
                style={styles.segBar}
                accessibilityRole="tablist"
                accessibilityLabel="设置分类"
                {...settingsTrackProps}
              >
                {segThumbWidth > 0 ? (
                  <Animated.View
                    pointerEvents="none"
                    style={[
                      styles.segThumb,
                      {
                        width: segThumbWidth,
                        transform: [{ translateX: segThumbTranslateX }],
                      },
                    ]}
                  />
                ) : null}
                {SETTINGS_CABINS.map((tab) => {
                  const active = activeCabin === tab.key;
                  const showUpdateDot = tab.key === 3 && hasAppUpdateAvailable;
                  return (
                    <Pressable
                      key={tab.key}
                      testID={`settings-cabin-tab-${tab.key}`}
                      onPress={() => handleSelectCabin(tab.key)}
                      accessibilityRole="tab"
                      accessibilityLabel={
                        showUpdateDot ? `${tab.label}，有新版本可更新` : tab.label
                      }
                      aria-selected={active}
                      style={[
                        styles.segBtn,
                        Platform.OS === 'web'
                          ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
                          : null,
                      ]}
                    >
                      <View style={styles.segLabelWrap}>
                        <Text
                          style={[
                            styles.segBtnText,
                            active && styles.segBtnTextActive,
                          ]}
                        >
                          {tab.label}
                        </Text>
                        {showUpdateDot ? <View style={styles.segUpdateDot} /> : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View
            style={[
              styles.settingsBodyWrap,
              isWide && [
                styles.settingsBodyWide,
                { paddingHorizontal: horizontalPadding },
              ],
            ]}
          >
            {isWide ? (
              <ScrollView
                style={styles.sidebarScroll}
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: 24 }}
              >
                <View style={styles.wideSidebar}>
                  <Text style={styles.wideSidebarKicker}>配置分类</Text>
                  <View accessibilityRole="tablist" accessibilityLabel="设置分类" style={{ gap: 6 }}>
                    {SETTINGS_CABINS.map((tab) => {
                      const active = activeCabin === tab.key;
                      const showUpdateDot = tab.key === 3 && hasAppUpdateAvailable;
                      return (
                        <Pressable
                          key={tab.key}
                          testID={`settings-wide-tab-${tab.key}`}
                          onPress={() => handleSelectCabin(tab.key)}
                          accessibilityRole="tab"
                          accessibilityLabel={
                            showUpdateDot ? `${tab.label}，有新版本可更新` : tab.label
                          }
                          aria-selected={active}
                          style={({ pressed }) => [
                            styles.wideSidebarItem,
                            active && styles.wideSidebarItemActive,
                            Platform.OS === 'web'
                              ? ({ outlineStyle: 'none' } as unknown as ViewStyle)
                              : null,
                            pressed && { opacity: 0.85 },
                          ]}
                        >
                          <View style={styles.wideSidebarItemHead}>
                            <Text
                              style={[
                                styles.wideSidebarItemLabel,
                                active && styles.wideSidebarItemLabelActive,
                              ]}
                            >
                              {tab.label}
                            </Text>
                            {showUpdateDot ? (
                              <View style={styles.wideSidebarUpdateDot} />
                            ) : null}
                          </View>
                          <Text
                            style={[
                              styles.wideSidebarItemHint,
                              active && styles.wideSidebarItemHintActive,
                            ]}
                            numberOfLines={1}
                          >
                            {tab.hint}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <View style={[styles.wideSidebarDivider, { backgroundColor: activePalette.hairline }]} />
                  <Text style={styles.wideSidebarKicker}>外观与空间</Text>
                  <AppearanceButton />
                  <View accessibilityRole="radiogroup" accessibilityLabel="外观" style={styles.wideSidebarToggleRow}>
                    <Pressable
                      onPress={() => void setUiTheme('dawn')}
                      hitSlop={resolveTouchHitSlop(40)}
                      accessibilityRole="radio"
                      aria-checked={uiTheme === 'dawn'}
                      style={[
                        styles.wideSidebarPill,
                        uiTheme === 'dawn' && { backgroundColor: activePalette.pine, borderColor: activePalette.pine },
                      ]}
                    >
                      <Text
                        style={[
                          styles.wideSidebarPillText,
                          { color: uiTheme === 'dawn' ? '#FFFFFF' : activePalette.ink },
                        ]}
                      >
                        浅色
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void setUiTheme('obsidian')}
                      hitSlop={resolveTouchHitSlop(40)}
                      accessibilityRole="radio"
                      aria-checked={uiTheme === 'obsidian'}
                      style={[
                        styles.wideSidebarPill,
                        uiTheme === 'obsidian' && { backgroundColor: activePalette.pine, borderColor: activePalette.pine },
                      ]}
                    >
                      <Text
                        style={[
                          styles.wideSidebarPillText,
                          { color: uiTheme === 'obsidian' ? '#0A0B0E' : activePalette.ink },
                        ]}
                      >
                        深色
                      </Text>
                    </Pressable>
                  </View>
                </View>
              </ScrollView>
            ) : null}

            {/* 当前激活舱位滚动区 */}
            <ScrollView
              ref={cabinScrollRef}
              style={styles.cabinScroll}
              contentContainerStyle={[
                styles.cabinScrollContent,
                isWide && styles.cabinScrollContentWide,
              ]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              {...(Platform.OS === 'web'
                ? ({ dataSet: { 'settings-scroll': '1' } } as Record<
                    string,
                    unknown
                  >)
                : {})}
            >
              <Animated.View
                style={{
                  opacity: cabinOpacity,
                  transform: [{ translateY: cabinTranslateY }],
                }}
              >
                {activeCabin === 0
                  ? renderVoiceCabin()
                  : activeCabin === 1
                    ? renderModelCabin()
                    : activeCabin === 2
                      ? renderBookSourceCabin()
                      : renderBackupCabin()}
              </Animated.View>
            </ScrollView>
          </View>
        </SafeAreaView>
      </Animated.View>

      <GeminiSetupSheet visible={setup} onClose={() => setSetup(false)}
        onAdvanced={() => setAdvanced(true)} />
      <OpenAISetupSheet visible={openAISetup} onClose={() => setOpenAISetup(false)}
        onAdvanced={() => setAdvanced(true)} />
      {orbStyleOpen && (
        <VoiceOrbStyleSheet
          value={voiceOrbStyle}
          onSelect={(style) => void setVoiceOrbStyle(style)}
          onClose={() => setOrbStyleOpen(false)}
        />
      )}
      <ModelPickerSheet
        visible={modelPickerTarget !== null}
        onClose={() => setModelPickerTarget(null)}
        channel={modelPickerTarget === 'text_form' ? 'text' : 'voice'}
        currentModel={
          modelPickerTarget === 'voice_quick'
            ? (voiceEndpoint?.model ?? '')
            : modelPickerTarget === 'voice_form'
              ? voiceModelName
              : modelPickerTarget === 'openai_direct_form'
                ? openAIDirectModel
                : modelName
        }
        endpointHost={modelPickerHost}
        canApplyDirectly={modelPickerCanApplyDirectly}
        onLoadModels={loadModelsForPicker}
        onApplyModel={applyPickedModel}
      />
      <SheetModal visible={confirmText} title="清除文字密钥？" onClose={() => setConfirmText(false)}>
        <View style={{ gap: 16 }}>
          <Text style={styles.cardSubtitle}>此后需要重新填写文字密钥才能在线问答或生成复盘。语音通话、书架和记录不受影响。</Text>
          <Pressable accessibilityRole="button" style={styles.dangerBtn} disabled={busyText}
            onPress={async () => {
              if (!activeEndpoint || !canReuseTextKey) { setConfirmText(false); return; }
              setSavingText(true);
              try {
                await clearEndpointApiKey(activeEndpoint.id);
                clearConnectionTestStatus();
                setApiKeyDraft('');
                setShowKey(false);
                setConfirmText(false);
              } catch { showToast('未能清除密钥，请稍后重试。', 'error'); }
              finally { setSavingText(false); }
            }}>
            <Text style={styles.dangerBtnText}>{savingText ? '正在清除…' : '确认清除文字密钥'}</Text>
          </Pressable>
        </View>
      </SheetModal>
      <SheetModal visible={confirmVoice} title="移除语音服务？" onClose={() => setConfirmVoice(false)}>
        <View style={{gap:16}}>
          <Text style={styles.cardSubtitle}>停止使用当前语音连接并移除单独保存的语音密钥。书架、通话记录和文字服务不受影响。</Text>
          <Pressable accessibilityRole="button" style={styles.dangerBtn} disabled={removingVoice}
            onPress={async () => {
              probeRef.current?.abort();
              await handleDeleteVoice();
              setConfirmVoice(false);
            }}>
            <Text style={styles.dangerBtnText}>{removingVoice ? '正在移除…' : '确认移除语音'}</Text>
          </Pressable>
        </View>
      </SheetModal>
      {/* 删除私有书源二次确认抽屉 */}
      <SheetModal
        visible={deleteTargetBookSource !== null}
        onClose={() => !deletingBookSource && setDeleteTargetBookSource(null)}
        title="确认删除私有书源"
        subtitle="删除后将同步移除该书源的本机安全密钥与离线目录缓存，但已导入个人知识库的书籍卡片会完整保留。"
        footer={
          <View style={styles.modalFooterRow}>
            <SecondaryButton
              label="取消"
              fullWidth={false}
              style={styles.flex1}
              disabled={deletingBookSource}
              onPress={() => setDeleteTargetBookSource(null)}
            />
            <PrimaryButton
              label="确认删除"
              fullWidth={false}
              style={[styles.flex1, styles.dangerConfirmBtn]}
              loading={deletingBookSource}
              onPress={() => void handleConfirmDeleteBookSource()}
            />
          </View>
        }
      >
        {deleteTargetBookSource ? (
          <View style={styles.noticeBox}>
            <Text style={styles.bookSourceDeleteModalName}>
              {deleteTargetBookSource.name}
            </Text>
            <Text
              style={styles.bookSourceDeleteModalUrl}
              numberOfLines={2}
              ellipsizeMode="middle"
            >
              {deleteTargetBookSource.catalogUrl}
            </Text>
          </View>
        ) : null}
      </SheetModal>

      {/* 11 项成长记录 + 阅读数据 JSON 导出抽屉 */}
      <SheetModal
        visible={exportOpen}
        onClose={() => {
          if (writingBackup || exporting) return;
          setExportOpen(false);
          setExportResult(null);
        }}
        title={includeRecordings ? '导出备份文件' : '导出轻量备份'}
        subtitle={includeRecordings ? '含可迁移的录音。不会导出 API 密钥。' : '不含录音和 API 密钥。原设备上的录音不受影响。'}
        footer={
          <View style={styles.modalFooterRow}>
            {Platform.OS === 'web' && <SecondaryButton
              label="一键复制"
              icon={<CopyIcon size={15} color={colors.text.primary} />}
              fullWidth={false}
              style={styles.flex1}
              disabled={!exportResult || exporting}
              onPress={() => void handleCopyExportJson()}
            />}
            <PrimaryButton
              label={Platform.OS === 'web' ? '下载 .json' : '选择文件夹并保存'}
              loading={writingBackup}
              fullWidth={false}
              style={styles.flex1}
              disabled={!exportResult || exporting}
              onPress={() => void handleDownloadExportJson()}
            />
          </View>
        }
      >
        <View style={styles.noticeBox}>
          <Text style={styles.noticeText}>
            {includeRecordings ? BACKUP_AUDIO_PRIVACY_REMINDER : LIGHT_BACKUP_NOTICE}
            {omitComicAssets ? ' 未附带本机漫画页图，请另行保留原始 CBZ。'
              : exportResult?.snapshot.comicAssets?.length
                ? ` 含本机导入的漫画页图 ${exportResult.snapshot.comicAssets.length} 张。` : ''}
            {exportResult?.snapshot.readingState?.comicPageProgress?.length
              ? ` 已记录 ${exportResult.snapshot.readingState.comicPageProgress.length} 个漫画章节的续读页码。` : ''}
          </Text>
        </View>

        <View style={[styles.readingDetailCard, styles.audioScopeNoticeBox]}>
          <Text style={styles.readingDetailTitle}>
            阅读与兴趣
          </Text>
          <View style={styles.tableCountGrid}>
            <View style={styles.tableCountChip}>
              <Text style={styles.tableCountLbl}>阅读进度</Text>
              <Text style={styles.tableCountNum}>
                {currentReadingStats.books} 本
              </Text>
            </View>
            <View style={styles.tableCountChip}>
              <Text style={styles.tableCountLbl}>章节书签</Text>
              <Text style={styles.tableCountNum}>
                {currentReadingStats.bookmarks} 处
              </Text>
            </View>
            <View style={styles.tableCountChip}>
              <Text style={styles.tableCountLbl}>划线笔记</Text>
              <Text style={styles.tableCountNum}>
                {currentReadingStats.notes} 条
              </Text>
            </View>
            <View style={styles.tableCountChip}>
              <Text style={styles.tableCountLbl}>收藏回复</Text>
              <Text style={styles.tableCountNum}>
                {currentReadingStats.favorites} 条
              </Text>
            </View>
            <View style={styles.tableCountChip}>
              <Text style={styles.tableCountLbl}>用户兴趣偏好</Text>
              <Text style={styles.tableCountNum}>
                {currentInterestsCount > 0
                  ? `${currentInterestsCount} 项`
                  : '未设置'}
              </Text>
            </View>
            <View style={styles.tableCountChip}>
              <Text style={styles.tableCountLbl}>已保存封面</Text>
              <Text style={styles.tableCountNum}>
                {currentBookCoversCount} 本
              </Text>
            </View>
          </View>
          <Text style={styles.readingDetailSub}>
            保留阅读排版偏好。连接设置中的密钥和书源凭证不随文件迁移。
          </Text>
        </View>

        <View
          style={[
            styles.noticeBox,
            styles.audioScopeNoticeBox,
            exportAudioCounts.embeddedAudioCount > 0 && styles.amberNoticeBox,
          ]}
        >
          <View style={styles.audioCountRow}>
            <View style={styles.audioCountChip}>
              <Text style={styles.audioCountLbl}>内嵌原声（含于本次 JSON）</Text>
              <Text style={styles.audioCountVal}>
                {exportAudioCounts.embeddedAudioCount} 条
              </Text>
            </View>
            <View style={styles.audioCountChip}>
              <Text style={styles.audioCountLbl}>仅原设备可用</Text>
              <Text style={styles.audioCountVal}>
                {exportAudioCounts.localOnlyAudioCount} 条
              </Text>
            </View>
          </View>
          <Text style={styles.noticeText}>{includeRecordings ? BACKUP_AUDIO_SCOPE_NOTICE : '已排除全部录音，保留对话文字和学习记录。'}</Text>
        </View>

        {exporting ? (
          <Text style={styles.loadingHint}>
            正在整理对话和阅读记录…
          </Text>
        ) : exportResult ? (
          <View style={styles.exportBody}>
            <View style={styles.exportMetaRow}>
              <Badge
                label={`Schema v${exportResult.snapshot.schemaVersion} · ${exportSize}`}
                tone="sage"
              />
              <Text style={styles.exportMetaText}>
                导出于{' '}
                {new Date(exportResult.snapshot.exportedAt).toLocaleString('zh-CN')}
              </Text>
            </View>
            {Platform.OS === 'web' && <TextInput
              accessibilityLabel="备份开头预览"
              value={exportPreviewText}
              multiline
              editable={false}
              selectTextOnFocus
              style={[styles.jsonCodeBox, webInputNoOutline]}
            />}
          </View>
        ) : null}
      </SheetModal>

      {/* 11 表 + 阅读数据 JSON 导入校验与二次确认恢复抽屉 */}
      <SheetModal
        visible={importOpen}
        onClose={closeImport}
        title={importPreview ? '二次确认并恢复备份' : '导入本地 JSON 备份'}
        subtitle={
          importPreview
            ? importPreview.hasReadingState
              ? '确认后将用备份替换当前设备上的书籍、练习与阅读记录。'
              : '已通过结构校验，但检测到旧版备份不含阅读记录，请确认下方提醒后再恢复。'
            : `支持选择本地 .json 备份文件或粘贴 JSON 正文（兼容 Schema ${SUPPORTED_BACKUP_VERSION_LABEL}），先校验预览再二次确认。`
        }
        footer={
          importPreview ? (
            <View style={styles.modalFooterRow}>
              <SecondaryButton
                label="返回修改"
                fullWidth={false}
                style={styles.flex1}
                disabled={importing}
                onPress={() => setImportPreview(null)}
              />
              <PrimaryButton
                label={
                  importPreview.hasReadingState
                    ? '二次确认并恢复'
                    : '知情并继续恢复'
                }
                fullWidth={false}
                style={styles.modalConfirmBtn}
                loading={importing}
                onPress={() => void handleConfirmImport()}
              />
            </View>
          ) : (
            <View style={styles.modalFooterRow}>
              <SecondaryButton
                label="取消"
                fullWidth={false}
                style={styles.flex1}
                disabled={pickingImportFile}
                onPress={closeImport}
              />
              <PrimaryButton
                label="校验并预览恢复"
                fullWidth={false}
                style={styles.modalConfirmBtn}
                disabled={pickingImportFile}
                onPress={() => handleValidateImport()}
              />
            </View>
          )
        }
      >
        <View style={[styles.noticeBox, styles.importScopeNoticeBox, losesClips && styles.amberNoticeBox]}>
          {losesClips ? (
            <Text accessibilityRole="alert" style={[styles.noticeText, styles.amberNoticeText]}>
              {importPreview?.embeddedAudioCount === 0
                ? '这份备份不含录音。'
                : `这份备份仅含 ${importPreview?.embeddedAudioCount} 条可迁移的原声。`}
              恢复将覆盖本机通话原声（{currentBackupAudioCounts.embeddedAudioCount} 条）。如需保留，请先导出含录音的备份。
            </Text>
          ) : <Text style={styles.noticeText}>{BACKUP_AUDIO_SCOPE_NOTICE}</Text>}
        </View>

        {!importPreview ? (
          <View style={styles.importBody}>
            <SecondaryButton
              label={
                pickingImportFile
                  ? '正在读取备份文件…'
                  : importSelectedFileMeta
                    ? `重新选择 .json 备份（当前：${importSelectedFileMeta.fileName}）`
                    : '选择本地 .json 备份文件'
              }
              icon={<BookIcon size={15} color={colors.text.primary} />}
              loading={pickingImportFile}
              onPress={() => void handlePickBackupJsonFile()}
            />

            {importSelectedFileMeta ? (
              <Text style={styles.importFileHint} numberOfLines={1}>
                已载入文件：{importSelectedFileMeta.fileName}（
                {formatBackupByteSize(importSelectedFileMeta.sizeBytes)}）
              </Text>
            ) : null}

            <Text style={styles.importDividerLabel}>
              或直接粘贴导出的 JSON 备份文本（仅在点击「校验并预览恢复」时解析）：
            </Text>

            <TextInput
              key={importInputKey}
              defaultValue={!importSelectedFileMeta && importRawJsonRef.current.length <= LARGE_JSON_PREVIEW_CHAR_LIMIT
                ? importRawJsonRef.current : ''}
              onChangeText={(text) => {
                importRawJsonRef.current = text;
                if (importSelectedFileMeta) setImportSelectedFileMeta(null);
                if (importError) setImportError(null);
                if (importIssues.length > 0) setImportIssues([]);
              }}
              multiline
              textAlignVertical="top"
              placeholder={`粘贴 {"exportVersion": 1, "schemaVersion": ${LATEST_BACKUP_SCHEMA_VERSION}, "tables": { ... }}`}
              placeholderTextColor={activePalette.subtle}
              style={[styles.importInputBox, webInputNoOutline]}
            />
            {importError ? (
              <View style={styles.errorBox} accessibilityRole="alert">
                <Text style={styles.errorTitle}>{importError}</Text>
                {importIssues.slice(0, 5).map((issue, idx) => (
                  <Text key={`${idx}-${issue}`} style={styles.errorText}>
                    • {issue}
                  </Text>
                ))}
                {importIssues.length > 5 ? (
                  <Text style={styles.errorText}>
                    • 其余 {importIssues.length - 5} 项校验异常已省略，请核对备份完整性
                  </Text>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.previewBody}>
            <View style={styles.previewBanner}>
              <CheckIcon size={16} color={iconPineColor} />
              <Text style={styles.previewBannerText}>
                11 项成长记录校验通过（Schema v{importPreview.schemaVersion}）· 共{' '}
                {importPreview.totalRows} 条记录
                {importPreview.comicPageCount > 0 ? `，附带漫画页图 ${importPreview.comicPageCount} 张` : ''}
                {importPreview.comicPositionCount > 0 ? `，可恢复 ${importPreview.comicPositionCount} 个漫画章节的页码` : ''}
              </Text>
            </View>

            {importPreview.comicWarning ? (
              <View style={styles.amberNoticeBox}>
                <Text accessibilityRole="alert" style={styles.noticeText}>{importPreview.comicWarning}</Text>
              </View>
            ) : null}

            <View style={styles.tableCountGrid}>
              {importPreview.counts.map((c) => (
                <View key={c.key} style={styles.tableCountChip}>
                  <Text style={styles.tableCountLbl}>{c.label}</Text>
                  <Text style={styles.tableCountNum}>{c.count}</Text>
                </View>
              ))}
            </View>

            {importPreview.hasReadingState && importPreview.readingCounts ? (
              <View style={styles.readingDetailCard}>
                <Text style={styles.readingDetailTitle}>
                  阅读、兴趣与书封数据明细（将完整恢复）
                </Text>
                <View style={styles.tableCountGrid}>
                  <View style={styles.tableCountChip}>
                    <Text style={styles.tableCountLbl}>阅读进度</Text>
                    <Text style={styles.tableCountNum}>
                      {importPreview.readingCounts.books} 本书
                    </Text>
                  </View>
                  <View style={styles.tableCountChip}>
                    <Text style={styles.tableCountLbl}>章节书签</Text>
                    <Text style={styles.tableCountNum}>
                      {importPreview.readingCounts.bookmarks} 处
                    </Text>
                  </View>
                  <View style={styles.tableCountChip}>
                    <Text style={styles.tableCountLbl}>划线笔记</Text>
                    <Text style={styles.tableCountNum}>
                      {importPreview.readingCounts.notes} 条
                    </Text>
                  </View>
                  <View style={styles.tableCountChip}>
                    <Text style={styles.tableCountLbl}>收藏回复</Text>
                    <Text style={styles.tableCountNum}>
                      {importPreview.readingCounts.favorites} 条
                    </Text>
                  </View>
                  <View style={styles.tableCountChip}>
                    <Text style={styles.tableCountLbl}>用户兴趣偏好</Text>
                    <Text style={styles.tableCountNum}>
                      {importPreview.userInterestsCount > 0
                        ? `${importPreview.userInterestsCount} 项`
                        : '未设置'}
                    </Text>
                  </View>
                  <View style={styles.tableCountChip}>
                    <Text style={styles.tableCountLbl}>已保存封面</Text>
                    <Text style={styles.tableCountNum}>
                      {importPreview.bookCoversCount} 本
                    </Text>
                  </View>
                </View>
                <Text style={styles.readingDetailSub}>
                  {importPreview.userInterestLabels.length > 0
                    ? `包含兴趣方向：${importPreview.userInterestLabels.join('、')}；同步恢复阅读字号、行距、字体与夜间模式偏好。`
                    : '同步恢复阅读字号、行距、字体与夜间模式等排版偏好。'}
                </Text>
              </View>
            ) : (
              <View
                style={styles.legacyWarningCard}
                accessibilityRole="alert"
              >
                <Text style={styles.legacyWarningTitle}>
                  旧版备份提醒：恢复将清空当前设备的阅读记录
                </Text>
                <Text style={styles.legacyWarningBody}>
                  {importPreview.legacyWarning ||
                    LEGACY_BACKUP_READING_STATE_WARNING}
                </Text>
                <Text style={styles.legacyWarningBullet}>
                  • 该旧版备份不包含阅读进度、书签、划线笔记和收藏回复，继续恢复将清空当前设备的这些阅读记录。
                </Text>
              </View>
            )}

            <View
              style={[
                styles.noticeBox,
                importPreview.embeddedAudioCount > 0 && styles.amberNoticeBox,
              ]}
            >
              <View style={styles.audioCountRow}>
                <View style={styles.audioCountChip}>
                  <Text style={styles.audioCountLbl}>内嵌原声（随备份恢复）</Text>
                  <Text style={styles.audioCountVal}>
                    {importPreview.embeddedAudioCount} 条
                  </Text>
                </View>
                <View style={styles.audioCountChip}>
                  <Text style={styles.audioCountLbl}>仅原设备可用</Text>
                  <Text style={styles.audioCountVal}>
                    {importPreview.localOnlyAudioCount} 条
                  </Text>
                </View>
              </View>
              <Text style={styles.noticeText}>
                {BACKUP_AUDIO_PRIVACY_REMINDER}
              </Text>
            </View>

            <View style={styles.noticeBox}>
              <Text style={styles.noticeText}>
                导出时间 {new Date(importPreview.exportedAt).toLocaleString('zh-CN')}{'\n'}
                恢复会覆盖这台设备的现有记录。AI 连接、密钥和书源设置会保留。
              </Text>
            </View>

            {importError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{importError}</Text>
              </View>
            ) : null}
          </View>
        )}
      </SheetModal>

      <SheetModal
        visible={sourceMarketOpen}
        onClose={() => setSourceMarketOpen(false)}
        title="精选源市场"
        subtitle="可连续添加多个来源"
        scrollRef={marketResultsScroll}
        toolbar={
          <View style={styles.marketModalTopControls}>
            <View accessibilityRole="tablist" accessibilityLabel="来源类型" style={styles.marketKindSegment}>
              {(['book', 'comic', 'video'] as const).map((kind) => {
                const active = marketKind === kind;
                return (
                  <Pressable
                    key={kind}
                    accessibilityRole="tab"
                    aria-selected={active}
                    onPress={() => {
                      if (active) return;
                      setSourceMediaTab(kind);
                      setPresetCategoryFilter('all');
                      setPresetSearchQuery('');
                      setSourceMarketError(null);
                      setCustomSourceFormOpen(false);
                      handleStartNewBookSource(kind);
                    }}
                    style={[styles.marketKindBtn, active && styles.marketKindBtnActive]}
                  >
                    <Text style={[styles.marketKindBtnText, active && styles.marketKindBtnTextActive]}>
                      {kind === 'comic'
                        ? '漫画'
                        : `${kind === 'book' ? '书籍' : '影视'} (${getCuratedPresetsByMediaKind(kind).length})`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <SourceMarketFilters
              query={presetSearchQuery}
              onChangeQuery={setPresetSearchQuery}
              searchLabel={marketKind === 'comic' ? '搜索漫画源' : marketKind === 'video' ? '搜索影视源' : '搜索书籍源'}
              filter={presetCategoryFilter}
              onChangeFilter={setPresetCategoryFilter}
              groups={marketGrouped}
              showCounts={marketKind !== 'comic'}
              trailingAction={(() => {
                const seen = new Set<string>();
                const pending = marketFiltered.filter((preset) => {
                  if (preset.adapterStatus !== 'ready' || isUnavailableCuratedSource(preset)) return false;
                  const key = getSourceCatalogKey(preset);
                  if (seen.has(key) || marketSourcesByKey.get(key)?.enabled) return false;
                  seen.add(key);
                  return true;
                });
                if (pending.length === 0) return null;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`一键加入当前分类的全部 ${pending.length} 个源`}
                    disabled={Boolean(addingPresetId || savingBookSource || batchAddingMarket)}
                    onPress={() => void handleBatchAddMarketPresets(pending)}
                    style={({ pressed }) => [
                      styles.marketBatchPillBtn,
                      Boolean(addingPresetId || savingBookSource || batchAddingMarket) && styles.btnDisabled,
                      pressed && { opacity: 0.78 },
                    ]}
                  >
                    <Text style={styles.marketBatchPillText}>
                      {batchAddingMarket
                        ? `${batchAddingMarket.done}/${batchAddingMarket.total}`
                        : `＋ 一键加入 (${pending.length})`}
                    </Text>
                  </Pressable>
                );
              })()}
            />
            {marketError ? (
              <View style={styles.errorBox}>
                <Text accessibilityRole="alert" style={styles.errorText} numberOfLines={3}>
                  {marketError.preset.name} · {marketError.message}
                </Text>
                <Pressable accessibilityRole="button" disabled={Boolean(addingPresetId || savingBookSource)} onPress={() => void handleQuickAddCuratedPreset(marketError.preset)}>
                  <Text style={styles.marketRetry}>重试连接</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        }
        footer={
          <View style={[styles.marketModalFooter, marketKind === 'comic' && styles.marketModalFooterComic]}>
            {marketKind !== 'comic' ? (
              <Text style={styles.marketModalFooterStat}>
                已配置 {bookSources.length} 个源（书{' '}
                {bookSources.filter((s) => resolveSourceMediaKind(s) === 'book').length} · 漫{' '}
                {bookSources.filter((s) => resolveSourceMediaKind(s) === 'comic').length} · 影{' '}
                {bookSources.filter((s) => resolveSourceMediaKind(s) === 'video').length}）
              </Text>
            ) : null}
            <PrimaryButton
              label="完成"
              fullWidth={false}
              onPress={() => setSourceMarketOpen(false)}
            />
          </View>
        }
      >
        <View style={styles.marketModalBody}>
          {/* 默认环境 R2 书库置顶条（仅书籍源） */}
          {marketKind === 'book' && marketEnvDefault &&
          presetCategoryFilter === 'all' && !presetSearchQuery.trim() ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void handleQuickAddCuratedPreset({
                  id: 'env-default',
                  mediaKind: 'book',
                  categoryId: 'zh_classics',
                  categoryLabel: '默认书库',
                  label: marketEnvDefault.name || '我的成长书库',
                  name: marketEnvDefault.name || '我的成长书库',
                  catalogUrl: marketEnvDefault.catalogUrl,
                  authType: 'none',
                  protocolLabel: '晴语目录',
                  language: 'zh',
                  adapterStatus: 'ready',
                  description: '当前环境预置的中文个人成长书库。',
                  tags: ['默认书库'],
                });
              }}
              style={({ pressed }) => [
                styles.envDefaultPresetBar,
                pressed && { opacity: 0.85 },
              ]}
            >
              <View style={styles.curatedCardCopy}>
                <Text style={styles.curatedCardTitle}>
                  {marketEnvDefault.name || '我的成长书库'}（默认精选）
                </Text>
                <Text style={styles.curatedCardDesc} numberOfLines={1}>
                  {marketEnvDefault.catalogUrl}
                </Text>
              </View>
              <View style={styles.pineTinyTag}>
                <Text style={styles.pineTinyTagText}>
                  {marketSourcesByKey.has(getSourceCatalogKey({ catalogUrl: marketEnvDefault.catalogUrl })) ||
                  marketSourcesByKey.has(getSourceCatalogKey({
                    catalogUrl: `${marketEnvDefault.catalogUrl.trim().replace(/\/+$/, '')}/catalog.json`,
                  }))
                    ? '已配置'
                    : '＋ 启用'}
                </Text>
              </View>
            </Pressable>
          ) : null}

          {/* 极简单行列表（高信息密度，一屏看 7~8 项） */}
          <View style={styles.marketCompactList}>
            {marketFiltered.map((preset, idx) => {
              const savedSource = marketSourcesByKey.get(getSourceCatalogKey(preset));
              const alreadyAdded = savedSource !== undefined;
              const canOpen = savedSource?.enabled === true && getVideoSourceAccess(savedSource).canBrowse;
              const isCurrent = savedSource?.enabled === true && savedSource.id === activeBookSourceId && marketKind !== 'video';
              const isTemplate = preset.adapterStatus === 'template';
              const isBusy = addingPresetId === preset.id;
              const actionLabel = canOpen ? '看片单'
                : isCurrent ? '当前使用'
                : alreadyAdded ? savedSource.enabled ? (marketKind === 'video' ? '已收藏' : '切换') : '启用'
                : preset.requireAgeConfirmation ? '已满 18 岁，添加' : '＋ 添加';
              return (
                <View
                  key={preset.id}
                  style={[
                    styles.marketRow,
                    idx > 0 && styles.marketRowDivider,
                  ]}
                >
                  <View style={styles.marketRowCopy}>
                    <View style={styles.marketRowTitleLine}>
                      <Text style={styles.marketRowTitle} numberOfLines={1}>
                        {preset.label}
                      </Text>
                      {(preset.scaleLabel || preset.dailyUpdateLabel) ? (
                        <View style={styles.pineTinyTag}>
                          <Text style={styles.pineTinyTagText} numberOfLines={1}>
                            {[preset.scaleLabel, preset.dailyUpdateLabel].filter(Boolean).join(' · ')}
                          </Text>
                        </View>
                      ) : null}
                      {preset.bookQuality === 'premium' ? (
                        <PremiumSourceBadge sparkle={marketSparkleId &&
                          (preset.id === marketSparkleId || presetCategoryFilter === 'book_adult')
                          ? marketSparkle : undefined} />
                      ) : null}
                      <View style={styles.neutralTinyTag}>
                        <Text style={styles.neutralTinyTagText}>
                          {preset.protocolLabel}
                        </Text>
                      </View>
                      {preset.videoQuality ? (
                        <View style={styles.pineTinyTag}>
                          <Text style={styles.pineTinyTagText}>
                            {preset.videoQuality === 'premium' ? '优质' : '高清'}
                          </Text>
                        </View>
                      ) : null}
                      {preset.adult ? (
                        <View style={styles.amberTinyTag}>
                          <Text style={styles.amberTinyTagText}>18+</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={styles.curatedCardDesc} numberOfLines={1}>
                      {preset.description}
                    </Text>
                  </View>
                  <Pressable
                    disabled={Boolean(addingPresetId || savingBookSource || isCurrent)}
                    onPress={() => void handleQuickAddCuratedPreset(preset)}
                    accessibilityRole="button"
                    aria-busy={isBusy}
                    accessibilityLabel={`${actionLabel} ${preset.label}`}
                    style={({ pressed }) => [
                      alreadyAdded
                        ? styles.xsSilkBtn
                        : isTemplate
                          ? styles.xsWarmBtn
                          : styles.xsPineBtn,
                      pressed && { opacity: 0.78 },
                    ]}
                  >
                    <Text
                      style={
                        alreadyAdded
                          ? styles.xsSilkBtnText
                          : isTemplate
                            ? styles.xsWarmBtnText
                            : styles.xsPineBtnText
                      }
                    >
                      {isBusy ? '正在连接…' : actionLabel}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
            {marketFiltered.length === 0 ? (
              <Pressable accessibilityRole="button" onPress={() => { setPresetSearchQuery(''); setPresetCategoryFilter('all'); }}>
                <Text style={styles.marketEmptyHint}>未找到匹配的精选源，查看全部</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </SheetModal>
    </View>
  );
}

function createStyles(palette: AppSurfacePalette, isDark: boolean) {
  const cardSurface = isDark
    ? palette.surfaceTranslucent
    : Platform.OS === 'android'
      ? '#FFFEFC'
      : 'rgba(255, 255, 255, 0.88)';
  const subtleSurface = isDark ? palette.surfaceSubtle : palette.canvas;
  const recessedSurface = isDark ? palette.surfaceSubtle : palette.preset === 'classic' ? '#F5F1E9' : palette.pineSoftTint;
  const solidSurface = isDark ? palette.surfaceSubtle : '#FFFFFF';
  const pineSolid = palette.primarySolid;
  const warmAccent = isDark ? palette.warm : palette.warmDeep;
  const dangerBg = isDark ? 'rgba(255, 110, 92, 0.14)' : '#FCECEB';
  const dangerBorder = isDark ? 'rgba(255, 110, 92, 0.34)' : 'rgba(194, 65, 59, 0.24)';
  const dangerText = isDark ? '#FF8778' : '#C2413B';
  const amberBg = isDark ? 'rgba(255, 184, 76, 0.14)' : '#FDF5E6';
  const amberBorder = isDark ? 'rgba(255, 184, 76, 0.34)' : 'rgba(202, 138, 4, 0.24)';
  const amberText = isDark ? '#FFC46B' : '#8E5B13';
  const glassWebShadow: ViewStyle =
    Platform.OS === 'web'
      ? isDark
        ? ({
            backdropFilter: 'blur(22px) saturate(165%)',
            WebkitBackdropFilter: 'blur(22px) saturate(165%)',
            boxShadow:
              '0 14px 34px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.12)',
          } as unknown as ViewStyle)
        : ({
            backdropFilter: 'blur(18px) saturate(155%)',
            WebkitBackdropFilter: 'blur(18px) saturate(155%)',
            boxShadow:
              '0 10px 28px -12px rgba(24, 48, 38, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.78)',
          } as unknown as ViewStyle)
      : {};
  const frostedCardBg = isDark
    ? palette.surfaceTranslucent
    : Platform.OS === 'android'
      ? palette.surfaceAndroid
      : 'rgba(255, 255, 255, 0.74)';
  const frostedElevatedBg = isDark
    ? palette.preset === 'classic' ? 'rgba(34, 48, 42, 0.92)' : palette.surfaceSubtle
    : 'rgba(255, 255, 255, 0.90)';
  const frostedSoftBg = isDark
    ? 'rgba(255, 255, 255, 0.045)'
    : 'rgba(255, 255, 255, 0.54)';

  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: palette.canvas,
    },
    viewportLayer: {
      flex: 1,
    },
    safeRoot: {
      flex: 1,
      width: '100%',
      maxWidth: 768,
      alignSelf: 'center',
    },
    safeRootWide: {
      maxWidth: 1200,
    },
    settingsBodyWrap: {
      flex: 1,
      minHeight: 0,
    },
    settingsBodyWide: {
      flexDirection: 'row',
      alignItems: 'stretch',
      gap: 24,
      paddingTop: 8,
    },
    sidebarScroll: {
      width: 236,
      flexGrow: 0,
      flexShrink: 0,
    },
    wideSidebar: {
      width: '100%',
      flexShrink: 0,
      backgroundColor: isDark ? palette.surfaceTranslucent : 'rgba(255, 255, 255, 0.78)',
      borderRadius: 20,
      borderWidth: 1,
      borderColor: palette.hairline,
      padding: 12,
      gap: 6,
      ...glassWebShadow,
    },
    wideSidebarKicker: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
      paddingHorizontal: 12,
      paddingVertical: 4,
    },
    wideSidebarItem: {
      minHeight: 48,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
      gap: 2,
    },
    wideSidebarItemActive: {
      backgroundColor: palette.pineSoft,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.pineBorder,
    },
    wideSidebarItemHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    wideSidebarItemLabel: {
      fontSize: 14,
      fontWeight: '600',
      color: palette.ink,
    },
    wideSidebarItemLabelActive: {
      color: palette.pine,
      fontWeight: '700',
    },
    wideSidebarItemHint: {
      fontSize: 12,
      color: palette.muted,
    },
    wideSidebarItemHintActive: {
      color: isDark ? palette.ink : palette.pineDark,
    },
    wideSidebarUpdateDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: palette.warm,
    },
    wideSidebarDivider: {
      height: 1,
      marginVertical: 6,
    },
    wideSidebarToggleRow: {
      flexDirection: 'row',
      gap: 6,
    },
    wideSidebarPill: {
      flex: 1,
      minHeight: 40,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.hairline,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? palette.surfaceSubtle : 'rgba(128, 140, 134, 0.08)',
    },
    wideSidebarPillText: {
      fontSize: 12,
      fontWeight: '700',
    },
    actionLink: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
    actionText: { color: palette.pine, fontSize: 13, fontWeight: '700' },
    topBar: {
      minHeight: 56,
      paddingHorizontal: 16,
      paddingVertical: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    topBarLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      minWidth: 0,
      flex: 1,
    },
    circleBackBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: palette.glassPillBg,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: '#1F2622',
      shadowOpacity: isDark ? 0.3 : 0.06,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 2,
    },
    pageTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 19,
      fontWeight: '700',
      color: palette.ink,
      letterSpacing: 0.3,
    },
    topStatusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 5,
      borderRadius: 999,
      borderWidth: 1,
    },
    topStatusPillPine: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    topStatusPillMuted: {
      backgroundColor: palette.surfaceSubtle,
      borderColor: palette.hairline,
    },
    topStatusDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    topStatusText: {
      fontSize: 12,
      fontWeight: '600',
    },
    topStatusTextPine: {
      color: palette.pine,
    },
    topStatusTextMuted: {
      color: palette.muted,
    },

    /* 8B 四舱弹性分段滑块 */
    segWrap: {
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 8,
    },
    segBar: {
      position: 'relative',
      flexDirection: 'row',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(31, 38, 34, 0.06)',
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.hairline,
      borderRadius: 14,
      padding: 4,
    },
    segThumb: {
      position: 'absolute',
      top: 4,
      bottom: 4,
      left: 4,
      borderRadius: 10,
      backgroundColor: isDark ? palette.surfaceElevated : '#FFFFFF',
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? palette.hairlineStrong : 'transparent',
      shadowColor: '#1F2622',
      shadowOpacity: isDark ? 0.35 : 0.1,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
      elevation: 2,
    },
    segBtn: {
      flex: 1,
      minHeight: 44,
      paddingVertical: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      zIndex: 1,
    },
    segBtnText: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.muted,
    },
    segBtnTextActive: {
      color: palette.pine,
    },
    segLabelWrap: {
      position: 'relative',
      flexDirection: 'row',
      alignItems: 'center',
    },
    segUpdateDot: {
      position: 'absolute',
      top: -2,
      right: -8,
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: palette.warm,
    },

    cabinScroll: {
      flex: 1,
      minWidth: 0,
      minHeight: 0,
    },
    cabinScrollContent: {
      paddingHorizontal: 16,
      paddingTop: 4,
      paddingBottom: 56,
    },
    cabinScrollContentWide: {
      paddingHorizontal: 0,
      paddingTop: 0,
      paddingBottom: 40,
    },
    cabinStack: {
      gap: 16,
    },

    /* 丝绸卡片 / 暗夜琉璃玻璃卡片 */
    silkCard: {
      backgroundColor: cardSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 20,
      padding: 16,
      gap: 16,
      shadowColor: '#262E28',
      shadowOpacity: isDark ? 0.32 : 0.045,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
      elevation: 2,
      ...glassWebShadow,
    },
    switchCard: {
      padding: 0,
      gap: 0,
      overflow: 'hidden',
    },
    cardHeadRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 8,
    },
    cardTitleGroup: {
      flex: 1,
      minWidth: 160,
      gap: 2,
    },
    voiceTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    cardTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 16,
      fontWeight: '700',
      color: palette.ink,
    },
    cardSubtitle: {
      fontSize: 13,
      color: palette.muted,
      lineHeight: 20,
    },

    miniStatusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      borderWidth: 1,
    },
    miniStatusPillPine: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    miniStatusPillMuted: {
      backgroundColor: palette.surfaceSubtle,
      borderColor: palette.hairline,
    },
    miniStatusDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    miniStatusText: {
      fontSize: 12,
      fontWeight: '700',
    },
    miniStatusTextPine: {
      color: palette.pine,
    },
    miniStatusTextMuted: {
      color: palette.muted,
    },

    /* 厂商横向芯片 */
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      paddingVertical: 2,
    },
    providerChip: {
      minHeight: 40,
      flexGrow: 1,
      justifyContent: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: solidSurface,
    },
    providerChipActive: {
      backgroundColor: pineSolid,
      borderColor: isDark ? palette.pineBorder : pineSolid,
    },
    providerChipText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.ink,
    },
    providerChipTextActive: {
      color: '#FFFFFF',
    },
    /* 表单控件 */
    formField: {
      gap: 8,
    },
    fieldLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    keyLabelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      flexWrap: 'wrap',
    },
    formLabel: {
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.ink,
    },
    fieldHintPine: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    fieldHintMuted: {
      fontSize: 12,
      color: palette.muted,
      flexShrink: 1,
    },
    modelBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      backgroundColor: recessedSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    modelBarCopy: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    modelBarLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    modelBarValue: {
      fontFamily: DAWN_MONO_FONT,
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
    },
    modelFetchChip: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 36,
      gap: 4,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    modelFetchChipText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    textInput: {
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      backgroundColor: subtleSurface,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 13.5,
      color: palette.ink,
    },
    monoInput: {
      fontFamily: DAWN_MONO_FONT,
      fontSize: 12.5,
    },
    keyInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    keyInputFlex: {
      flex: 1,
    },
    toggleKeyBtn: {
      minHeight: 44,
      paddingHorizontal: 12,
      paddingVertical: 8,
      justifyContent: 'center',
      borderRadius: 12,
      backgroundColor: palette.surfaceSubtle,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    toggleKeyText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.ink,
    },
    clearKeyRow: {
      alignItems: 'flex-start',
      marginTop: 2,
    },

    /* 按钮族 */
    actionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    flex1: {
      flex: 1,
    },
    pineBtn: {
      backgroundColor: pineSolid,
      minHeight: 44,
      borderRadius: 14,
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? palette.pineBorder : 'transparent',
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: palette.pineDark,
      shadowOpacity: 0.22,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    pineBtnText: {
      color: '#FFFFFF',
      fontSize: 13.5,
      fontWeight: '700',
    },
    dawnBtn: {
      backgroundColor: palette.warm,
      minHeight: 44,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: palette.warmDeep,
      shadowOpacity: 0.24,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    dawnBtnText: {
      color: '#FFFFFF',
      fontSize: 13.5,
      fontWeight: '700',
    },
    silkBtn: {
      backgroundColor: recessedSurface,
      minHeight: 44,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    silkBtnText: {
      color: palette.ink,
      fontSize: 13.5,
      fontWeight: '700',
    },
    dangerBtn: {
      backgroundColor: dangerBg,
      minHeight: 44,
      borderWidth: 1,
      borderColor: dangerBorder,
      borderRadius: 14,
      paddingVertical: 12,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dangerBtnText: {
      color: dangerText,
      fontSize: 12.5,
      fontWeight: '700',
    },
    btnDisabled: {
      opacity: 0.52,
    },

    /* 提示与探测横幅 */
    noticeBox: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: recessedSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      gap: 6,
    },
    amberNoticeBox: {
      backgroundColor: amberBg,
      borderColor: amberBorder,
    },
    noticeText: {
      fontSize: 12,
      lineHeight: 18,
      color: palette.muted,
    },
    amberNoticeText: {
      color: amberText,
    },
    probeBanner: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
    },
    probeBannerOk: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    probeBannerErr: {
      backgroundColor: dangerBg,
      borderColor: dangerBorder,
    },
    probeText: {
      fontSize: 12,
      lineHeight: 18,
      fontWeight: '600',
    },
    probeTextOk: {
      color: palette.pine,
    },
    probeTextErr: {
      color: dangerText,
    },

    /* 舱 1：发音高亮入口卡 */
    speechFeatureCard: {
      backgroundColor: palette.warmSoft,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      borderRadius: 18,
      paddingHorizontal: 14,
      paddingVertical: 14,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      shadowColor: palette.warm,
      shadowOpacity: isDark ? 0.24 : 0.1,
      shadowRadius: 14,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
      ...glassWebShadow,
    },
    speechOrb: {
      width: 40,
      height: 40,
      borderRadius: 20,
      backgroundColor: palette.warm,
      alignItems: 'center',
      justifyContent: 'center',
      shadowColor: palette.warmDeep,
      shadowOpacity: 0.3,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
    },
    speechOrbIconWrap: {
      zIndex: 2,
      alignItems: 'center',
      justifyContent: 'center',
    },
    speechFeatureCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    speechTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexWrap: 'wrap',
    },
    speechFeatureTitle: {
      fontSize: 14.5,
      fontWeight: '700',
      color: palette.ink,
    },
    speechFeatureSub: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },

    /* 隐私开关卡 */
    switchRow: {
      paddingHorizontal: 14,
      paddingVertical: 12,
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    switchCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    switchTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    switchSub: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    hairlineDivider: {
      height: 1,
      backgroundColor: palette.hairline,
      marginHorizontal: 14,
    },

    /* 迷你标签（全部 >=12px） */
    pineTinyTag: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: palette.pineSoft,
    },
    pineTinyTagText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    dawnTinyTag: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: palette.warmSoft,
    },
    dawnTinyTagText: {
      fontSize: 12,
      fontWeight: '700',
      color: warmAccent,
    },
    amberTinyTag: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: amberBg,
    },
    amberTinyTagText: {
      fontSize: 12,
      fontWeight: '700',
      color: amberText,
    },
    neutralTinyTag: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: palette.surfaceSubtle,
    },
    neutralTinyTagText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    bookSourceList: {
      gap: 10,
    },
    bookSourceItem: {
      borderRadius: 14,
      padding: 12,
      backgroundColor: subtleSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      gap: 8,
    },
    bookSourceItemActive: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    bookSourceItemEditing: {
      borderColor: palette.warmBorder,
    },
    bookSourceItemHeader: {
      gap: 5,
    },
    bookSourceTitleRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    bookSourceName: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
      flex: 1,
      minWidth: 120,
    },
    bookSourceStatusRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 4,
    },
    bookSourceUrl: {
      fontFamily: DAWN_MONO_FONT,
      fontSize: 12,
      color: palette.muted,
    },
    bookSourceMetaRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    bookSourceItemActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    xsSilkBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 36,
      gap: 4,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    xsSilkBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.ink,
    },
    xsWarmBtn: {
      backgroundColor: palette.warmSoft,
      borderColor: palette.warmBorder,
    },
    xsWarmBtnText: {
      color: warmAccent,
    },
    xsPineBtn: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: pineSolid,
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? palette.pineBorder : 'transparent',
    },
    xsPineBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    xsDangerBtn: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: dangerBg,
      borderWidth: 1,
      borderColor: dangerBorder,
    },
    xsDangerBtnText: {
      fontSize: 12,
      fontWeight: '700',
      color: dangerText,
    },
    formSectionDivider: {
      height: 1,
      backgroundColor: palette.hairline,
      marginVertical: 2,
    },
    bookSourceFormHead: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    bookSourceFormTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
      minWidth: 0,
    },
    authChipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    authChip: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: subtleSurface,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    authChipActive: {
      backgroundColor: pineSolid,
      borderColor: isDark ? palette.pineBorder : pineSolid,
    },
    authChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    authChipTextActive: {
      color: '#FFFFFF',
    },
    bookSourceSecurityAlertBox: {
      backgroundColor: amberBg,
      borderWidth: 1,
      borderColor: amberBorder,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 4,
    },
    bookSourceSecurityAlertHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    bookSourceSecurityAlertTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: amberText,
    },
    bookSourceSecurityAlertText: {
      fontSize: 12,
      lineHeight: 18,
      color: isDark ? palette.ink : '#7B4716',
    },
    bookSourcePublicPrivacyBox: {
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 4,
    },
    bookSourcePublicPrivacyTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    bookSourcePublicPrivacyText: {
      fontSize: 12,
      lineHeight: 18,
      color: isDark ? palette.ink : '#2B5B47',
    },
    bookSourceShortcutBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      backgroundColor: palette.pineSoft,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    bookSourceShortcutCopy: {
      flex: 1,
      gap: 2,
    },
    bookSourceShortcutTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.pine,
    },
    bookSourceShortcutSub: {
      fontSize: 12,
      color: isDark ? palette.muted : '#3B6655',
    },

    /* 舱 3：备份统计与明细 */
    miniStatsRow: {
      flexDirection: 'row',
      gap: 8,
    },
    miniStatCell: {
      flex: 1,
      backgroundColor: recessedSurface,
      borderWidth: isDark ? 1 : 0,
      borderColor: palette.hairline,
      borderRadius: 12,
      paddingVertical: 10,
      paddingHorizontal: 6,
      alignItems: 'center',
      gap: 2,
    },
    miniStatNum: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 18,
      fontWeight: '700',
      color: palette.ink,
    },
    miniStatLbl: {
      fontSize: 12,
      color: palette.muted,
    },
    breakdownGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    breakdownCell: {
      flexBasis: '46%',
      flexGrow: 1,
      minWidth: 0,
      backgroundColor: solidSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    breakdownLbl: {
      fontSize: 12,
      color: palette.muted,
    },
    breakdownVal: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },

    /* 抽屉内部样式 */
    audioCountRow: {
      flexDirection: 'row',
      gap: 6,
    },
    audioCountChip: {
      flex: 1,
      backgroundColor: solidSurface,
      borderRadius: 10,
      paddingHorizontal: 8,
      paddingVertical: 6,
      borderWidth: 1,
      borderColor: palette.hairline,
      gap: 2,
    },
    audioCountLbl: {
      fontSize: 12,
      color: palette.muted,
    },
    audioCountVal: {
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.ink,
    },
    modalFooterRow: {
      flexDirection: 'row',
      gap: 10,
    },
    modalConfirmBtn: {
      flex: 1.3,
    },
    dangerConfirmBtn: {
      backgroundColor: '#C2413B',
    },
    bookSourceDeleteModalName: {
      fontSize: 14,
      fontWeight: '700',
      color: palette.ink,
    },
    bookSourceDeleteModalUrl: {
      fontFamily: DAWN_MONO_FONT,
      fontSize: 12,
      color: palette.muted,
    },
    readingDetailCard: {
      backgroundColor: subtleSurface,
      borderRadius: 14,
      padding: 12,
      borderWidth: 1,
      borderColor: palette.hairline,
      gap: 8,
    },
    audioScopeNoticeBox: {
      marginTop: 10,
    },
    importScopeNoticeBox: {
      marginBottom: 10,
    },
    readingDetailTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
    },
    readingDetailSub: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    tableCountGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    tableCountChip: {
      minWidth: '47%',
      flexGrow: 1,
      backgroundColor: solidSurface,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderWidth: 1,
      borderColor: palette.hairline,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    tableCountLbl: {
      fontSize: 12,
      color: palette.muted,
    },
    tableCountNum: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    loadingHint: {
      marginTop: 12,
      fontSize: 12.5,
      color: palette.muted,
      textAlign: 'center',
    },
    exportBody: {
      marginTop: 12,
      gap: 8,
    },
    exportMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      flexWrap: 'wrap',
    },
    exportMetaText: {
      fontSize: 12,
      color: palette.muted,
    },
    jsonCodeBox: {
      minHeight: 140,
      maxHeight: 200,
      backgroundColor: recessedSurface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      padding: 10,
      fontFamily: DAWN_MONO_FONT,
      fontSize: 12,
      color: palette.ink,
      textAlignVertical: 'top',
    },
    importBody: {
      gap: 10,
    },
    importFileHint: {
      fontSize: 12,
      color: palette.pine,
      fontWeight: '600',
    },
    importDividerLabel: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    importInputBox: {
      minHeight: 130,
      maxHeight: 190,
      backgroundColor: subtleSurface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      padding: 10,
      fontFamily: DAWN_MONO_FONT,
      fontSize: 12,
      color: palette.ink,
    },
    errorBox: {
      backgroundColor: dangerBg,
      borderWidth: 1,
      borderColor: dangerBorder,
      borderRadius: 12,
      padding: 12,
      gap: 4,
    },
    errorTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: dangerText,
    },
    errorText: {
      fontSize: 12,
      color: dangerText,
      lineHeight: 18,
    },
    previewBody: {
      gap: 10,
    },
    previewBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: palette.pineSoft,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    previewBannerText: {
      flex: 1,
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.pine,
    },
    legacyWarningCard: {
      backgroundColor: amberBg,
      borderWidth: 1,
      borderColor: amberBorder,
      borderRadius: 12,
      padding: 12,
      gap: 4,
    },
    legacyWarningTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: amberText,
    },
    legacyWarningBody: {
      fontSize: 12,
      color: isDark ? palette.ink : '#7B4716',
      lineHeight: 18,
    },
    legacyWarningBullet: {
      fontSize: 12,
      color: isDark ? palette.ink : '#7B4716',
      lineHeight: 18,
    },
    mediaKindTabRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginTop: 12,
    },
    mediaKindTabBtn: {
      flexGrow: 1,
      flexBasis: '22%',
      minWidth: 126,
      minHeight: 48,
      justifyContent: 'center',
      borderRadius: 14,
      paddingVertical: 10,
      paddingHorizontal: 10,
      backgroundColor: recessedSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      alignItems: 'center',
      gap: 2,
    },
    mediaKindTabBtnActive: {
      backgroundColor: pineSolid,
      borderColor: isDark ? palette.pineBorder : pineSolid,
    },
    mediaKindTabLabel: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
    },
    mediaKindTabLabelActive: {
      color: '#FFFFFF',
    },
    mediaKindTabMeta: {
      fontSize: 12,
      color: palette.muted,
      fontWeight: '500',
    },
    mediaKindTabMetaActive: {
      color: 'rgba(255,255,255,0.88)',
    },
    mediaKindBanner: {
      marginTop: 10,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 4,
      borderWidth: 1,
    },
    mediaKindBannerBook: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    mediaKindBannerFuture: {
      backgroundColor: palette.warmSoft,
      borderColor: palette.warmBorder,
    },
    mediaKindBannerTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    mediaKindBannerTitle: {
      fontSize: 12.5,
      fontWeight: '700',
    },
    mediaKindBannerTitleBook: {
      color: palette.pine,
    },
    mediaKindBannerTitleFuture: {
      color: warmAccent,
    },
    mediaKindBannerStat: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    mediaKindBannerDesc: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    videoRoadmapCard: {
      marginTop: 12,
      borderRadius: 14,
      padding: 14,
      backgroundColor: subtleSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      gap: 6,
    },
    videoRoadmapTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: palette.ink,
    },
    videoRoadmapDesc: {
      fontSize: 12.5,
      color: palette.muted,
      lineHeight: 19,
    },
    curatedRepoSection: {
      gap: 10,
    },
    curatedRepoHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 8,
    },
    curatedRepoTitleCol: {
      flex: 1,
      gap: 2,
    },
    envDefaultPresetBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 14,
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    curatedGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    sourceActionCardsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 10,
    },
    sourceEntryCard: {
      flexGrow: 1,
      flexBasis: 260,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: 14,
      backgroundColor: subtleSurface,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    sourceEntryCardPrimary: {
      backgroundColor: palette.pineSoft,
      borderColor: palette.pineBorder,
    },
    sourceEntryCardActive: {
      borderColor: palette.pine,
      backgroundColor: palette.pineSoft,
    },
    sourceEntryCardCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    sourceEntryCardTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    sourceEntryCardDesc: {
      fontSize: 12,
      color: palette.muted,
    },
    sourceEntryCtaPill: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: pineSolid,
      borderWidth: isDark ? 1 : 0,
      borderColor: isDark ? palette.pineBorder : 'transparent',
    },
    sourceEntryCtaPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    sourceEntryToggleText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.pine,
    },
    marketModalBody: {
      gap: 10,
      paddingBottom: 6,
    },
    marketModalTopControls: {
      gap: 8,
    },
    marketRetry: {
      alignSelf: 'flex-start',
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.pine,
      paddingVertical: 6,
    },
    marketKindSegment: {
      flexDirection: 'row',
      alignSelf: 'flex-start',
      padding: 4,
      borderRadius: 12,
      backgroundColor: recessedSurface,
      borderWidth: 1,
      borderColor: palette.hairline,
      gap: 4,
    },
    marketKindBtn: {
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 8,
    },
    marketKindBtnActive: {
      backgroundColor: pineSolid,
    },
    marketKindBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.muted,
    },
    marketKindBtnTextActive: {
      color: '#FFFFFF',
    },
    marketCompactList: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.hairline,
      backgroundColor: subtleSurface,
      overflow: 'hidden',
    },
    marketBatchPillBtn: {
      borderRadius: 999,
      minHeight: 36,
      paddingHorizontal: 12,
      justifyContent: 'center',
      backgroundColor: palette.pineSoft,
      borderWidth: 1,
      borderColor: palette.pineBorder,
    },
    marketBatchPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    marketRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    marketRowDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: palette.hairline,
    },
    marketRowCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    marketRowTitleLine: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      minWidth: 0,
    },
    marketRowTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    marketEmptyHint: {
      fontSize: 12.5,
      color: palette.muted,
      textAlign: 'center',
      paddingVertical: 24,
      paddingHorizontal: 12,
    },
    marketModalFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    marketModalFooterComic: {
      justifyContent: 'flex-end',
    },
    marketModalFooterStat: {
      fontSize: 12,
      color: palette.muted,
      flex: 1,
    },
    curatedCard: {
      flexGrow: 1,
      flexBasis: 260,
      backgroundColor: subtleSurface,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderWidth: 1,
      borderColor: palette.hairline,
      gap: 5,
    },
    curatedExpandedScroll: {
      maxHeight: 420,
      borderRadius: 12,
    },
    curatedExpandedScrollContent: {
      paddingRight: 2,
    },
    curatedToggleMoreBtn: {
      alignSelf: 'center',
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 7,
      borderRadius: 999,
      backgroundColor: recessedSurface,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      marginTop: 2,
    },
    curatedToggleMoreText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.pine,
    },
    curatedCardTop: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 8,
    },
    curatedCardCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    curatedCardTitle: {
      fontSize: 13.5,
      fontWeight: '700',
      color: palette.ink,
    },
    curatedCardBadgeRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 4,
    },
    curatedCardDesc: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    curatedTagRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 5,
    },
    curatedMiniTag: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 999,
      backgroundColor: palette.surfaceSubtle,
    },
    curatedMiniTagText: {
      fontSize: 12,
      color: palette.muted,
      fontWeight: '500',
    },

    /* 方案 A · 清透冰玻源库工作台 */
    sourceMediaChipRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    sourceMediaChipRowWide: {
      justifyContent: 'flex-start',
    },
    sourceMediaChip: {
      flex: 1,
      minWidth: 0,
      minHeight: 44,
      paddingHorizontal: 8,
      paddingVertical: 8,
      borderRadius: 999,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(255, 255, 255, 0.56)',
      borderWidth: 1,
      borderColor: palette.hairline,
      ...(Platform.OS === 'web'
        ? ({
            backdropFilter: 'blur(14px) saturate(140%)',
            WebkitBackdropFilter: 'blur(14px) saturate(140%)',
          } as unknown as ViewStyle)
        : {}),
    },
    sourceMediaChipWide: {
      flexGrow: 0,
      flexShrink: 0,
      flexBasis: 'auto',
      paddingHorizontal: 14,
    },
    sourceMediaChipLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: palette.muted,
    },
    sourceMediaChipCount: {
      minWidth: 18,
      height: 18,
      paddingHorizontal: 5,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(28, 38, 33, 0.07)',
    },
    sourceMediaChipCountText: {
      fontSize: 11,
      fontWeight: '600',
      color: palette.subtle,
    },
    sourcePanelStack: {
      gap: 12,
    },
    sourceHeroCard: {
      position: 'relative',
      overflow: 'hidden',
      borderRadius: 22,
      padding: 16,
      gap: 12,
      backgroundColor: frostedCardBg,
      borderWidth: 1,
      shadowColor: '#183026',
      shadowOpacity: isDark ? 0.42 : 0.08,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 8 },
      elevation: 3,
      ...glassWebShadow,
    },
    sourceHeroSheen: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      width: '40%',
      ...(Platform.OS === 'web'
        ? ({
            backgroundImage: isDark
              ? 'linear-gradient(90deg, transparent, rgba(255,255,255,0.08), transparent)'
              : 'linear-gradient(90deg, transparent, rgba(255,255,255,0.52), transparent)',
          } as unknown as ViewStyle)
        : {}),
    },
    sourceHeroTopRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: 10,
    },
    sourceHeroIdentity: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
    },
    sourceHeroIconBox: {
      width: 42,
      height: 42,
      borderRadius: 14,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    sourceHeroTitleCol: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    sourceHeroEyebrowRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    sourceHeroLiveDot: {
      width: 7,
      height: 7,
      borderRadius: 3.5,
    },
    sourceHeroEyebrow: {
      fontSize: 12,
      fontWeight: '600',
    },
    sourceHeroName: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 17,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 23,
    },
    sourceHeroCtaPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 36,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 999,
      backgroundColor: isDark ? palette.pine : pineSolid,
      flexShrink: 0,
    },
    sourceHeroCtaText: {
      fontSize: 12,
      fontWeight: '700',
      color: isDark ? '#081510' : '#FFFFFF',
    },
    sourceHeroFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
    },
    sourceHeroMetaWrap: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    sourceHeroMetaText: {
      fontSize: 12,
      color: palette.muted,
      flexShrink: 1,
    },
    sourceHeroFooterActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    sourceMiniGlassBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 32,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: frostedElevatedBg,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    sourceMiniGlassBtnText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.ink,
    },
    sourceMoreBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: frostedElevatedBg,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    sourceMoreBtnDots: {
      fontSize: 13,
      fontWeight: '800',
      color: palette.muted,
      letterSpacing: 1,
      marginTop: -2,
    },
    sourceMicroPill: {
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderRadius: 6,
    },
    sourceMicroPillText: {
      fontSize: 11,
      fontWeight: '700',
    },
    sourceDrawer: {
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    sourceDrawerUrlCol: {
      flex: 1,
      minWidth: 150,
    },
    sourceDrawerBadgeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minWidth: 0,
    },
    sourceDrawerUrlText: {
      fontFamily: DAWN_MONO_FONT,
      fontSize: 11.5,
      color: palette.subtle,
      flex: 1,
      minWidth: 0,
    },
    sourceDrawerBtnRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    sourceDrawerActionBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 30,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 10,
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(28, 38, 33, 0.06)',
    },
    sourceDrawerActionText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.ink,
    },
    sourceDrawerDangerBtn: {
      minHeight: 30,
      justifyContent: 'center',
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 10,
      backgroundColor: dangerBg,
      borderWidth: 1,
      borderColor: dangerBorder,
    },
    sourceDrawerDangerText: {
      fontSize: 12,
      fontWeight: '600',
      color: dangerText,
    },
    sourceEmptyHeroCard: {
      borderRadius: 22,
      paddingHorizontal: 20,
      paddingVertical: 24,
      alignItems: 'center',
      gap: 10,
      backgroundColor: frostedCardBg,
      borderWidth: 1,
      shadowColor: '#183026',
      shadowOpacity: isDark ? 0.36 : 0.06,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
      elevation: 2,
      ...glassWebShadow,
    },
    sourceEmptyIconBox: {
      width: 46,
      height: 46,
      borderRadius: 16,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sourceEmptyTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 16,
      fontWeight: '700',
      color: palette.ink,
      textAlign: 'center',
    },
    sourceEmptySub: {
      fontSize: 12.5,
      color: palette.muted,
      textAlign: 'center',
      lineHeight: 19,
      maxWidth: 300,
    },
    sourceEmptyCtaBtn: {
      marginTop: 4,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 40,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 999,
      backgroundColor: isDark ? palette.pine : pineSolid,
    },
    sourceEmptyCtaText: {
      fontSize: 13,
      fontWeight: '700',
      color: isDark ? '#081510' : '#FFFFFF',
    },
    sourceSecondaryCard: {
      borderRadius: 22,
      padding: 12,
      gap: 10,
      backgroundColor: frostedCardBg,
      borderWidth: 1,
      borderColor: palette.hairline,
      shadowColor: '#183026',
      shadowOpacity: isDark ? 0.34 : 0.055,
      shadowRadius: 18,
      shadowOffset: { width: 0, height: 6 },
      elevation: 2,
      ...glassWebShadow,
    },
    sourceSecondaryHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 4,
    },
    sourceSecondaryTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.muted,
    },
    sourceSecondaryHint: {
      fontSize: 11.5,
      color: palette.subtle,
    },
    sourceSecondaryList: {
      gap: 8,
    },
    sourceSecondaryRow: {
      borderRadius: 16,
      padding: 12,
      gap: 8,
      backgroundColor: frostedSoftBg,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    sourceSecondaryRowMain: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    sourceSecondaryCopy: {
      flex: 1,
      minWidth: 0,
      gap: 4,
    },
    sourceSecondaryNameRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    sourceSecondaryName: {
      fontSize: 14,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    sourceSecondarySub: {
      fontSize: 12,
      color: palette.subtle,
    },
    sourceSecondaryRowActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 0,
    },
    sourceSwitchPill: {
      minHeight: 34,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
    },
    sourceSwitchPillText: {
      fontSize: 12.5,
      fontWeight: '700',
    },
    sourceActionGrid: {
      flexDirection: 'row',
      gap: 10,
    },
    sourceActionTile: {
      flex: 1,
      minWidth: 0,
      minHeight: 96,
      borderRadius: 20,
      padding: 14,
      justifyContent: 'space-between',
      gap: 10,
      backgroundColor: frostedCardBg,
      borderWidth: 1,
      borderColor: palette.hairline,
      shadowColor: '#183026',
      shadowOpacity: isDark ? 0.34 : 0.055,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 2,
      ...glassWebShadow,
    },
    sourceActionTileTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    sourceActionIconBadge: {
      width: 30,
      height: 30,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sourceActionIconNeutral: {
      width: 30,
      height: 30,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(28, 38, 33, 0.06)',
    },
    sourceActionCountPill: {
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: frostedElevatedBg,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    sourceActionCountText: {
      fontSize: 11,
      fontWeight: '700',
    },
    sourceActionToggleText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.subtle,
    },
    sourceActionCopy: {
      gap: 2,
    },
    sourceActionTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: palette.ink,
    },
    sourceActionSub: {
      fontSize: 12,
      color: palette.muted,
    },
    sourceFormGlassCard: {
      borderRadius: 22,
      padding: 16,
      gap: 14,
      backgroundColor: frostedCardBg,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
      shadowColor: '#183026',
      shadowOpacity: isDark ? 0.38 : 0.07,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 8 },
      elevation: 3,
      ...glassWebShadow,
    },

    /* 方案 B · 语音舱暖阳声境一体化舞台 */
    voiceStageCard: {
      position: 'relative',
      overflow: 'hidden',
      borderRadius: 24,
      padding: 16,
      gap: 14,
      backgroundColor: frostedCardBg,
      borderWidth: 1,
      borderColor: palette.warmBorder,
      shadowColor: isDark ? '#000000' : '#C86A36',
      shadowOpacity: isDark ? 0.42 : 0.1,
      shadowRadius: 22,
      shadowOffset: { width: 0, height: 8 },
      elevation: 3,
      ...glassWebShadow,
    },
    voiceStageTopRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
    },
    voiceOrbStageBtn: {
      width: 72,
      height: 72,
      borderRadius: 36,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      position: 'relative',
    },
    voiceOrbHalo: {
      position: 'absolute',
      top: 2,
      right: 2,
      bottom: 2,
      left: 2,
      borderRadius: 34,
      backgroundColor: isDark ? 'rgba(244, 166, 108, 0.14)' : 'rgba(232, 135, 84, 0.14)',
      ...(Platform.OS === 'web'
        ? ({
            filter: 'blur(8px)',
          } as unknown as ViewStyle)
        : {}),
    },
    voiceStageCopy: {
      flex: 1,
      minWidth: 0,
      gap: 3,
    },
    voiceStageEyebrowRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    voiceStageLiveDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    voiceStageEyebrow: {
      fontSize: 12,
      fontWeight: '700',
    },
    voiceStageTitle: {
      fontFamily: DAWN_TITLE_FONT,
      fontSize: 18,
      fontWeight: '700',
      color: palette.ink,
      lineHeight: 24,
    },
    voiceStageSub: {
      fontSize: 12,
      color: palette.muted,
    },
    voiceStageActionsRow: {
      flexDirection: 'row',
      gap: 10,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: palette.hairline,
    },
    voiceStageActionPrimary: {
      flex: 1,
      minHeight: 44,
      paddingHorizontal: 8,
      paddingVertical: 9,
      borderRadius: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      backgroundColor: frostedElevatedBg,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    voiceStageActionPrimaryText: {
      fontSize: 13,
      fontWeight: '700',
      color: palette.ink,
    },
    voiceStageActionSecondary: {
      flex: 1,
      minHeight: 44,
      paddingHorizontal: 8,
      paddingVertical: 9,
      borderRadius: 14,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
      backgroundColor: frostedSoftBg,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    voiceStageActionSecondaryText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: palette.muted,
    },
    voiceChannelCard: {
      borderRadius: 22,
      padding: 16,
      gap: 14,
      backgroundColor: frostedCardBg,
      borderWidth: 1,
      borderColor: palette.hairline,
      shadowColor: '#183026',
      shadowOpacity: isDark ? 0.38 : 0.065,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 8 },
      elevation: 2,
      ...glassWebShadow,
    },
    voiceChannelHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    voiceChannelTitleRow: {
      flex: 1,
      minWidth: 0,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    voiceChannelIconBox: {
      width: 34,
      height: 34,
      borderRadius: 12,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    voiceChannelTitleCol: {
      flex: 1,
      minWidth: 0,
      gap: 1,
    },
    voiceChannelSub: {
      fontSize: 12,
      color: palette.muted,
    },
    voiceAdvPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      minHeight: 32,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: frostedSoftBg,
      borderWidth: 1,
      borderColor: palette.hairline,
      flexShrink: 0,
    },
    voiceAdvPillText: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.pine,
    },
    voiceEngineGrid: {
      flexDirection: 'row',
      gap: 10,
    },
    voiceEngineCard: {
      flex: 1,
      minWidth: 0,
      minHeight: 68,
      borderRadius: 16,
      paddingHorizontal: 10,
      paddingVertical: 11,
      justifyContent: 'space-between',
      gap: 6,
      backgroundColor: frostedSoftBg,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    voiceEngineTop: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 4,
    },
    voiceEngineTitle: {
      fontSize: 12.5,
      fontWeight: '700',
      color: palette.ink,
      flexShrink: 1,
    },
    voiceEngineDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      flexShrink: 0,
    },
    voiceEngineMeta: {
      fontFamily: DAWN_MONO_FONT,
      fontSize: 11.5,
      color: palette.subtle,
    },
    voiceModelStrip: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderRadius: 14,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: frostedSoftBg,
      borderWidth: 1,
      borderColor: palette.hairline,
    },
    voiceModelSwitchPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 32,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      flexShrink: 0,
    },
    voiceModelSwitchText: {
      fontSize: 12,
      fontWeight: '700',
    },
    voiceChannelHint: {
      fontSize: 12,
      color: palette.muted,
      lineHeight: 18,
    },
    voicePrimaryCta: {
      minHeight: 44,
      borderRadius: 14,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
      paddingVertical: 11,
      backgroundColor: isDark ? palette.pine : pineSolid,
      shadowColor: palette.pine,
      shadowOpacity: isDark ? 0.24 : 0.16,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 2,
    },
    voicePrimaryCtaText: {
      fontSize: 14,
      fontWeight: '700',
      color: isDark ? '#081510' : '#FFFFFF',
    },
    voiceSecondaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      gap: 8,
      paddingTop: 2,
    },
    voiceSecondaryChip: {
      minHeight: 32,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: frostedSoftBg,
      borderWidth: 1,
      borderColor: palette.hairlineStrong,
    },
    voiceSecondaryChipText: {
      fontSize: 12,
      fontWeight: '600',
      color: palette.ink,
    },
    voiceSecondaryDangerChip: {
      minHeight: 32,
      justifyContent: 'center',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: dangerBg,
      borderWidth: 1,
      borderColor: dangerBorder,
    },
    voiceSecondaryDangerText: {
      fontSize: 12,
      fontWeight: '600',
      color: dangerText,
    },
    voicePrefsSection: {
      paddingHorizontal: 4,
      paddingTop: 2,
      gap: 2,
    },
    voicePrefsKicker: {
      fontSize: 12,
      fontWeight: '700',
      color: palette.subtle,
      letterSpacing: 0.6,
      paddingHorizontal: 8,
      paddingBottom: 6,
    },
    voicePrefRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      minHeight: 58,
      paddingHorizontal: 8,
      paddingVertical: 10,
      borderRadius: 14,
    },
    voicePrefDivider: {
      height: 1,
      marginHorizontal: 8,
      backgroundColor: palette.hairline,
    },
  });
}
