/**
 * 晴语（LumiTalk）v2.1 端点安全配置、独立文字/语音端点管理、通道诊断与 11 表备份导入导出用例
 *
 * 安全红线：
 * - 变更 `baseUrl` / `wsBaseUrl` / `model` / `requiresApiKey` 时强制签发新 `endpoint_id` 并清空旧端点密钥，防止密钥漂移至陌生地址；
 * - API Key 仅走 `SecretStore`，永不进入 11 张业务表或备份 JSON；
 * - 文字端点与语音端点严格隔离，严禁把纯文字端点（如 DeepSeek）静默复用或误绑为实时语音端点；
 * - 连通性测试仅发送固定探测文本，零用户数据外发；
 * - 导入备份前执行严格两步校验，失败时绝不触碰原库。
 */

import { archivedCall } from './archiveVoice';
import {
  comicBackupWarning, exportComicAssets, restoreSnapshotWithComics,
} from '../infrastructure/backup/comicBackup';
import {
  isOpenAIRealtimeDirectEndpoint,
  liveDestination,
  openAIRealtimeBrokerAccessCodeIssue,
  openAIRealtimeDirectApiKeyIssue,
  openAIRealtimeEndpointIssue,
  openAIRealtimeModelIssue,
  serviceAddressIssue,
} from '../domain/serviceAddress';
import {
  EndpointConfigSchema,
  VoicePreferencesSchema,
} from '../domain/schemas';
import type {
  BackupReadingState,
  BackupSnapshot,
  EndpointCapability,
  EndpointConfig,
  VoiceChannelPreference,
  VoicePreferences,
  VoiceRoutingBlockedCode,
  VoiceRoutingDecision,
  VoiceTransport,
} from '../domain/types';
import {
  OPENAI_REALTIME_MODEL,
  OPENAI_REALTIME_PROVIDER_ID,
  OPENAI_REALTIME_TRANSPORT,
} from '../domain/types';
import { DEFAULT_FEATURED_LIVE_VOICE } from '../content/voicePalette';
import {
  DEFAULT_GEMINI_LIVE_VOICE,
  normalizeTtsRate,
} from '../domain/speechFormatting';
import {
  resolveEndpointVoiceCapabilities,
  resolveVoiceRoutingDecision,
} from '../domain/voiceSessionEngine';
import {
  fetchAvailableModels,
  type AvailableModelItem,
  type FetchAvailableModelsResult,
  type ModelCatalogChannel,
  type ModelCatalogSource,
} from '../infrastructure/ai/modelCatalog';
import { OpenAICompatibleProvider } from '../infrastructure/ai/openaiProvider';
import {
  BACKUP_EXPORT_NOTICE,
  parseBackupSnapshotJson,
  prepareBackupExport,
  validateBackupSnapshot,
} from '../infrastructure/backup/backupSerializer';
import {
  generateEndpointId,
  hasEndpointIdentityChanged,
  LocalEndpointConfigStore,
} from '../infrastructure/storage/secretStore';
import type { LLMConnectionTestResult } from '../ports/coach';
import { getNowIsoUtc, type AppServiceDeps } from './helpers';

export interface SettingsStateSnapshot {
  endpoints: EndpointConfig[];
  activeEndpoint: EndpointConfig | null;
  activeEndpointHasApiKey: boolean;
  voiceEndpoint: EndpointConfig | null;
  voiceEndpointHasApiKey: boolean;
  voicePreferences: VoicePreferences;
}

export interface VoiceEndpointState {
  voiceEndpoint: EndpointConfig | null;
  hasVoiceApiKey: boolean;
  voicePreferences: VoicePreferences;
  capabilities: EndpointCapability[];
}

export interface SaveEndpointAndKeyInput {
  id?: string;
  providerId: string;
  name: string;
  baseUrl: string;
  wsBaseUrl?: string;
  model: string;
  requiresApiKey: boolean;
  isActive?: boolean;
  capabilities?: EndpointCapability[];
  /** 传入非空串表示写入密钥；传 null 或空串表示清空密钥；不传（undefined）表示保持现有密钥（端点轮换时强制清空旧密钥） */
  apiKey?: string | null;
}

export interface SaveEndpointAndKeyResult {
  config: EndpointConfig;
  rotated: boolean;
  previousEndpointId: string | null;
  hasApiKey: boolean;
}

export interface SaveVoiceEndpointConfigInput {
  /** 可选：直接绑定已有端点 ID，或更新已有语音端点 */
  id?: string;
  providerId?: string;
  name?: string;
  baseUrl?: string;
  wsBaseUrl?: string;
  model?: string;
  requiresApiKey?: boolean;
  capabilities?: EndpointCapability[];
  /** 是否同时设为文字激活端点（默认 false，绝不覆盖现有文字端点） */
  alsoActivateForText?: boolean;
  /** 可选：指定目标语音通道以做协议兼容校验并同步写入 voicePreferences.channel */
  targetChannel?: VoiceChannelPreference;
  /** 传入非空串表示写入密钥；传 null 或空串表示清空密钥；不传（undefined）表示保持现有密钥 */
  apiKey?: string | null;
}

export interface SaveVoiceEndpointConfigResult {
  config: EndpointConfig;
  rotated: boolean;
  previousEndpointId: string | null;
  hasApiKey: boolean;
  capabilities: EndpointCapability[];
  voicePreferences: VoicePreferences;
}

export type TextChannelStatus = 'ready' | 'missing_api_key' | 'unconfigured';

export type VoiceChannelStatus =
  | 'gemini_live_ready'
  | 'openai_realtime_ready'
  | 'turn_audio_ready'
  | 'device_offline'
  | 'unconfigured'
  | 'missing_api_key'
  | 'protocol_incompatible';

export interface TextChannelDiagnostic {
  status: TextChannelStatus;
  ready: boolean;
  label: string;
  detail: string;
  endpointId: string | null;
  endpointName: string | null;
  providerId: string | null;
  hasApiKey: boolean;
}

export interface VoiceChannelDiagnostic {
  status: VoiceChannelStatus;
  /** 仅当存在协议兼容且凭据就绪的在线语音端点、且当前未选择设备离线语音时为 true */
  realtimeReady: boolean;
  /** 设备离线语音通道是否可用 */
  offlineAvailable: boolean;
  effectiveTransport: VoiceTransport | null;
  preferredChannel: VoiceChannelPreference;
  label: string;
  detail: string;
  endpointId: string | null;
  endpointName: string | null;
  providerId: string | null;
  hasApiKey: boolean;
  capabilities: EndpointCapability[];
  blockedCode: VoiceRoutingBlockedCode | null;
  blockedReason: string | null;
  routingDecision: VoiceRoutingDecision;
}

export interface ChannelDiagnostics {
  text: TextChannelDiagnostic;
  voice: VoiceChannelDiagnostic;
}

export type {
  AvailableModelItem,
  FetchAvailableModelsResult,
  ModelCatalogChannel,
  ModelCatalogSource,
};

export interface ListAvailableModelsInput {
  channel: ModelCatalogChannel;
  endpointId?: string;
  providerId?: string;
  baseUrl?: string;
  wsBaseUrl?: string;
  apiKey?: string | null;
  requiresApiKey?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface SwitchEndpointModelInput {
  endpointId: string;
  channel: ModelCatalogChannel;
  model: string;
}

export interface SwitchEndpointModelResult {
  config: EndpointConfig;
  rotated: boolean;
  previousEndpointId: string | null;
  hasApiKey: boolean;
}

export interface TestEndpointConnectionInput {
  providerId?: string;
  endpointId?: string;
  baseUrl?: string;
  model?: string;
  requiresApiKey?: boolean;
  apiKey?: string | null;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ExportAppBackupOptions {
  omitAudio?: boolean;
  omitComicAssets?: boolean;
  readingState?: BackupReadingState;
}

export interface ExportBackupResult {
  json: string;
  snapshot: BackupSnapshot;
  notice: string;
}

export interface BackupReadingCounts {
  books: number;
  bookmarks: number;
  notes: number;
  favorites: number;
}

export interface BackupImportSummaryPreview {
  ok: boolean;
  message?: string;
  issues?: readonly string[];
  tableCounts?: Record<string, number>;
  hasReadingState: boolean;
  readingCounts?: BackupReadingCounts;
  legacyWarning?: string;
  comicWarning?: string;
}

export type ImportBackupResult =
  | {
      ok: true;
      snapshot: BackupSnapshot;
      cleanupFailed?: boolean;
      refreshFailed?: boolean;
      tableCounts: Record<string, number>;
      readingState: BackupReadingState | null;
      hasReadingState: boolean;
    }
  | {
      ok: false;
      message: string;
      issues: readonly string[];
    };

export const LEGACY_BACKUP_READING_STATE_WARNING =
  '该旧备份不含阅读进度、书签、划线笔记和收藏回复，恢复后会清空当前设备的这些阅读记录';

/**
 * 预览备份文件摘要（纯校验、不落库），供导入确认页展示 11 表数量、阅读记录统计及旧备份丢失告警。
 */
export function previewBackupImportSummary(
  rawJsonOrSnapshot: string | BackupSnapshot
): BackupImportSummaryPreview {
  const validation =
    typeof rawJsonOrSnapshot === 'string'
      ? parseBackupSnapshotJson(rawJsonOrSnapshot)
      : validateBackupSnapshot(rawJsonOrSnapshot);

  if (!validation.ok) {
    return {
      ok: false,
      message: validation.message,
      issues: validation.issues,
      hasReadingState: false,
    };
  }

  return summarizeValidatedBackup(validation.snapshot);
}

export function summarizeValidatedBackup(snapshot: BackupSnapshot): BackupImportSummaryPreview {
  const tableCounts: Record<string, number> = {};
  const comicWarning = comicBackupWarning(snapshot);
  for (const [tableName, rows] of Object.entries(snapshot.tables)) {
    tableCounts[tableName] = rows.length;
  }

  const rs = snapshot.readingState;
  if (!rs) {
    return {
      ok: true,
      tableCounts,
      hasReadingState: false,
      legacyWarning: LEGACY_BACKUP_READING_STATE_WARNING,
      ...(comicWarning ? { comicWarning } : {}),
    };
  }

  const progressEntries = Object.values(rs.readingProgressByBook);
  const bookmarks = progressEntries.reduce(
    (sum, entry) => sum + entry.bookmarkedCardIds.length,
    0
  );

  return {
    ok: true,
    tableCounts,
    hasReadingState: true,
    ...(comicWarning ? { comicWarning } : {}),
    readingCounts: {
      books: progressEntries.length,
      bookmarks,
      notes: rs.readingNotes.length,
      favorites: rs.favoriteReplies.length,
    },
  };
}

export interface SettingsUseCases {
  loadSettingsState(): Promise<SettingsStateSnapshot>;
  getVoiceEndpointState(): Promise<VoiceEndpointState>;
  saveEndpointAndKey(
    input: SaveEndpointAndKeyInput
  ): Promise<SaveEndpointAndKeyResult>;
  saveVoiceEndpointConfig(
    input: SaveVoiceEndpointConfigInput
  ): Promise<SaveVoiceEndpointConfigResult>;
  setActiveEndpoint(endpointId: string): Promise<SettingsStateSnapshot>;
  clearEndpointApiKey(endpointId: string): Promise<void>;
  saveVoicePreferences(
    prefs: Partial<VoicePreferences>
  ): Promise<VoicePreferences>;
  getChannelDiagnostics(options?: {
    platform?: 'web' | 'ios' | 'android';
  }): Promise<ChannelDiagnostics>;
  testEndpointConnection(
    input?: TestEndpointConnectionInput
  ): Promise<LLMConnectionTestResult>;
  listAvailableModels(
    input: ListAvailableModelsInput
  ): Promise<FetchAvailableModelsResult>;
  switchEndpointModel(
    input: SwitchEndpointModelInput
  ): Promise<SwitchEndpointModelResult>;
  exportAppBackup(options?: ExportAppBackupOptions): Promise<ExportBackupResult>;
  importAppBackup(
    rawJsonOrSnapshot: string | BackupSnapshot
  ): Promise<ImportBackupResult>;
}

const CAPABILITY_LABELS: Record<EndpointCapability, string> = {
  text: '文字',
  gemini_live: 'Gemini Live 实时语音',
  [OPENAI_REALTIME_TRANSPORT]: 'OpenAI Realtime 实时语音',
  turn_audio: 'TurnAudio 回合语音',
};

const OPENAI_VOICE_SETTINGS_MESSAGE = '请在实时语音设置中配置 OpenAI Realtime。';

export function resolveEndpointCapabilities(
  endpoint: Pick<
    EndpointConfig,
    'providerId' | 'capabilities' | 'baseUrl' | 'wsBaseUrl'
  >
): EndpointCapability[] {
  return resolveEndpointVoiceCapabilities(endpoint);
}

function detectDiagnosticPlatform(): 'web' | 'ios' | 'android' {
  try {
    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const rn = require('react-native') as {
        Platform?: { OS?: string };
      };
      const os = rn?.Platform?.OS;
      if (os === 'ios' || os === 'android' || os === 'web') {
        return os;
      }
    }
  } catch {
    // Vitest / Node 环境默认 web
  }
  return 'web';
}

function formatCapabilitiesLabel(
  capabilities: readonly EndpointCapability[]
): string {
  if (capabilities.length === 0) {
    return '无已知能力';
  }
  return capabilities.map((cap) => CAPABILITY_LABELS[cap]).join(' / ');
}

function normalizeVoicePreferences(prefs: VoicePreferences): VoicePreferences {
  const hasExplicitLegacyVoice = prefs.geminiVoiceName !== undefined;
  const hasExplicitLiveVoiceId = prefs.geminiLiveVoiceId !== undefined;
  const resolvedLiveVoiceId = hasExplicitLiveVoiceId
    ? prefs.geminiLiveVoiceId
    : hasExplicitLegacyVoice
      ? undefined
      : DEFAULT_FEATURED_LIVE_VOICE;
  return {
    channel: prefs.channel,
    voiceEndpointId: prefs.voiceEndpointId ?? null,
    allowUserNoteInVoiceTools: prefs.allowUserNoteInVoiceTools ?? false,
    geminiVoiceName: prefs.geminiVoiceName ?? DEFAULT_GEMINI_LIVE_VOICE,
    ...(typeof resolvedLiveVoiceId === 'string' && resolvedLiveVoiceId.trim()
      ? { geminiLiveVoiceId: resolvedLiveVoiceId.trim() }
      : {}),
    ...(prefs.openAIRealtimeVoiceId ? { openAIRealtimeVoiceId: prefs.openAIRealtimeVoiceId } : {}),
    autoMatchRoleVoice: prefs.autoMatchRoleVoice ?? false,
    ...(prefs.saveCallAudio === undefined ? {} : { saveCallAudio: prefs.saveCallAudio }),
    localTtsVoiceId: prefs.localTtsVoiceId ?? null,
    ttsRate: normalizeTtsRate(prefs.ttsRate),
    autoSpeakReplies: prefs.autoSpeakReplies ?? true,
    ...(prefs.bookNarrationEngine ? { bookNarrationEngine: prefs.bookNarrationEngine } : {}),
    ...(prefs.bookNarrationScope ? { bookNarrationScope: prefs.bookNarrationScope } : {}),
  };
}

interface PatchableVoicePreferencesStore {
  patchVoicePreferences(
    partial: Partial<VoicePreferences>
  ): Promise<VoicePreferences>;
}

function supportsPatchVoicePreferences(
  store: unknown
): store is PatchableVoicePreferencesStore {
  return (
    typeof store === 'object' &&
    store !== null &&
    'patchVoicePreferences' in store &&
    typeof (store as PatchableVoicePreferencesStore).patchVoicePreferences ===
      'function'
  );
}

const PartialVoicePreferencesSchema = VoicePreferencesSchema.partial().strict();

function assertVoiceEndpointCompatibility(params: {
  endpointName: string;
  capabilities: readonly EndpointCapability[];
  channel: VoiceChannelPreference;
}): void {
  const { endpointName, capabilities, channel } = params;
  const supportsGeminiLive = capabilities.includes('gemini_live');
  const supportsOpenAIRealtime = capabilities.includes(OPENAI_REALTIME_TRANSPORT);
  const supportsTurnAudio = capabilities.includes('turn_audio');

  if (channel === 'gemini_live' && !supportsGeminiLive) {
    throw new Error(
      `协议不兼容：端点「${endpointName}」仅支持${formatCapabilitiesLabel(capabilities)}，不支持 Gemini Live 实时语音。请改用支持 Gemini Live 的语音端点（如 Google Gemini Live）或切换语音通道。`
    );
  }

  if (channel === 'turn_audio' && !supportsTurnAudio) {
    throw new Error(
      `协议不兼容：端点「${endpointName}」仅支持${formatCapabilitiesLabel(capabilities)}，不支持 TurnAudio 回合语音。请改用支持 TurnAudio 的语音端点或切换语音通道。`
    );
  }

  if (channel === OPENAI_REALTIME_TRANSPORT && !supportsOpenAIRealtime) {
    throw new Error(`端点「${endpointName}」使用 ${formatCapabilitiesLabel(capabilities)}。请选择 OpenAI Realtime 专用语音端点。`);
  }

  if (!supportsGeminiLive && !supportsOpenAIRealtime && !supportsTurnAudio) {
    throw new Error(
      `协议不兼容：端点「${endpointName}」仅支持${formatCapabilitiesLabel(capabilities)}，无法绑定为语音端点。请使用支持 Gemini Live / TurnAudio 的端点（如 Google Gemini Live），或切换为设备离线语音。`
    );
  }
}

function nextVoiceEndpointChannel(
  target: VoiceChannelPreference | undefined,
  current: VoiceChannelPreference,
  capabilities: readonly EndpointCapability[]
): VoiceChannelPreference {
  if (target !== undefined) return target;
  if (capabilities.includes(OPENAI_REALTIME_TRANSPORT)) return OPENAI_REALTIME_TRANSPORT;
  if (current !== OPENAI_REALTIME_TRANSPORT) return current;
  if (capabilities.includes('gemini_live')) return 'gemini_live';
  return capabilities.includes('turn_audio') ? 'turn_audio' : current;
}

export function createSettingsUseCases(
  deps: Pick<
    AppServiceDeps,
    | 'repository'
    | 'secretStore'
    | 'endpointConfigStore'
    | 'createLLMProvider'
    | 'voiceRuntime'
    | 'clock'
  >
): SettingsUseCases {
  const clock = deps.clock ?? (() => new Date());

  const persistEndpointConfig = async (
    candidate: EndpointConfig,
    existing: EndpointConfig | null
  ): Promise<{
    savedConfig: EndpointConfig;
    rotated: boolean;
    previousEndpointId: string | null;
  }> => {
    let savedConfig: EndpointConfig;
    let rotated = false;
    let previousEndpointId: string | null = null;

    if (deps.endpointConfigStore instanceof LocalEndpointConfigStore) {
      const res =
        await deps.endpointConfigStore.saveEndpointWithVersioning(candidate);
      savedConfig = res.config;
      rotated = res.rotated;
      previousEndpointId = res.previousEndpointId;
    } else if (existing && hasEndpointIdentityChanged(existing, candidate)) {
      const newId = generateEndpointId(candidate.providerId);
      savedConfig = EndpointConfigSchema.parse({
        ...candidate,
        id: newId,
      });
      await deps.endpointConfigStore.saveEndpoint(savedConfig);
      rotated = true;
      previousEndpointId = existing.id;
    } else {
      await deps.endpointConfigStore.saveEndpoint(candidate);
      savedConfig = candidate;
    }

    // 安全核心：一旦 URL / wsBaseUrl / model / requiresApiKey 变化，立即销毁旧 endpoint_id 密钥
    if (rotated && previousEndpointId) {
      await deps.secretStore.deleteApiKey(previousEndpointId);
    }

    return { savedConfig, rotated, previousEndpointId };
  };

  const applyVoicePreferencesPatch = async (
    prefs: Partial<VoicePreferences>
  ): Promise<VoicePreferences> => {
    const validated = PartialVoicePreferencesSchema.parse(prefs);

    const explicitPatch: Partial<VoicePreferences> = {};
    if (validated.channel !== undefined) {
      explicitPatch.channel = validated.channel;
    }
    if (validated.voiceEndpointId !== undefined) {
      explicitPatch.voiceEndpointId = validated.voiceEndpointId;
    }
    if (validated.allowUserNoteInVoiceTools !== undefined) {
      explicitPatch.allowUserNoteInVoiceTools =
        validated.allowUserNoteInVoiceTools;
    }
    if (validated.geminiVoiceName !== undefined) {
      explicitPatch.geminiVoiceName = validated.geminiVoiceName;
    }
    if (validated.geminiLiveVoiceId !== undefined) {
      explicitPatch.geminiLiveVoiceId = validated.geminiLiveVoiceId;
    }
    if (validated.openAIRealtimeVoiceId !== undefined) {
      explicitPatch.openAIRealtimeVoiceId = validated.openAIRealtimeVoiceId;
    }
    if (validated.saveCallAudio !== undefined) {
      explicitPatch.saveCallAudio = validated.saveCallAudio;
    }
    if (validated.autoMatchRoleVoice !== undefined) {
      explicitPatch.autoMatchRoleVoice = validated.autoMatchRoleVoice;
    }
    if (validated.localTtsVoiceId !== undefined) {
      explicitPatch.localTtsVoiceId = validated.localTtsVoiceId;
    }
    if (validated.ttsRate !== undefined) {
      explicitPatch.ttsRate = validated.ttsRate;
    }
    if (validated.autoSpeakReplies !== undefined) {
      explicitPatch.autoSpeakReplies = validated.autoSpeakReplies;
    }
    if (validated.bookNarrationEngine !== undefined) {
      explicitPatch.bookNarrationEngine = validated.bookNarrationEngine;
    }
    if (validated.bookNarrationScope !== undefined) {
      explicitPatch.bookNarrationScope = validated.bookNarrationScope;
    }

    if (supportsPatchVoicePreferences(deps.endpointConfigStore)) {
      const saved =
        await deps.endpointConfigStore.patchVoicePreferences(explicitPatch);
      return normalizeVoicePreferences(saved);
    }

    const latest = await deps.endpointConfigStore.getVoicePreferences();
    const mergedForFallback: VoicePreferences = VoicePreferencesSchema.parse({
      ...latest,
      ...explicitPatch,
      channel: explicitPatch.channel ?? latest.channel,
    });
    await deps.endpointConfigStore.saveVoicePreferences(mergedForFallback);
    return normalizeVoicePreferences(
      await deps.endpointConfigStore.getVoicePreferences()
    );
  };

  const applyApiKeyUpdate = async (
    endpointId: string,
    apiKey: string | null | undefined
  ): Promise<boolean> => {
    if (apiKey !== undefined) {
      const trimmedKey = apiKey?.trim() ?? '';
      if (trimmedKey.length > 0) {
        await deps.secretStore.setApiKey(endpointId, trimmedKey);
      } else {
        await deps.secretStore.deleteApiKey(endpointId);
      }
    }
    return deps.secretStore.hasApiKey(endpointId);
  };

  const loadSettingsState = async (): Promise<SettingsStateSnapshot> => {
    const [endpoints, activeEndpoint, voiceEndpoint, rawVoicePrefs] =
      await Promise.all([
        deps.endpointConfigStore.listEndpoints(),
        deps.endpointConfigStore.getActiveEndpoint(),
        deps.endpointConfigStore.getActiveVoiceEndpoint(),
        deps.endpointConfigStore.getVoicePreferences(),
      ]);

    const [activeEndpointHasApiKey, voiceEndpointHasApiKey] = await Promise.all(
      [
        activeEndpoint
          ? deps.secretStore.hasApiKey(activeEndpoint.id)
          : Promise.resolve(false),
        voiceEndpoint
          ? deps.secretStore.hasApiKey(voiceEndpoint.id)
          : Promise.resolve(false),
      ]
    );

    return {
      endpoints,
      activeEndpoint,
      activeEndpointHasApiKey,
      voiceEndpoint,
      voiceEndpointHasApiKey,
      voicePreferences: normalizeVoicePreferences(rawVoicePrefs),
    };
  };

  const getVoiceEndpointState = async (): Promise<VoiceEndpointState> => {
    const [voiceEndpoint, rawVoicePrefs] = await Promise.all([
      deps.endpointConfigStore.getActiveVoiceEndpoint(),
      deps.endpointConfigStore.getVoicePreferences(),
    ]);
    const hasVoiceApiKey = voiceEndpoint
      ? await deps.secretStore.hasApiKey(voiceEndpoint.id)
      : false;
    const capabilities = voiceEndpoint
      ? resolveEndpointCapabilities(voiceEndpoint)
      : [];

    return {
      voiceEndpoint,
      hasVoiceApiKey,
      voicePreferences: normalizeVoicePreferences(rawVoicePrefs),
      capabilities,
    };
  };

  const saveEndpointAndKey = async (
    input: SaveEndpointAndKeyInput
  ): Promise<SaveEndpointAndKeyResult> => {
      const nowIso = getNowIsoUtc(clock);
      const existing = input.id?.trim()
        ? await deps.endpointConfigStore.getEndpoint(input.id.trim())
        : null;
      if (
        input.providerId.trim().toLowerCase() === OPENAI_REALTIME_PROVIDER_ID ||
        existing?.providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID
      ) {
        throw new Error(OPENAI_VOICE_SETTINGS_MESSAGE);
      }

      const issue = serviceAddressIssue(input.baseUrl, 'text', input.requiresApiKey || !!input.apiKey?.trim())
        ?? (input.wsBaseUrl?.trim() ? serviceAddressIssue(input.wsBaseUrl, 'socket') : null);
      if (issue) throw new Error(issue);

      const candidateId =
        existing?.id ??
        input.id?.trim() ??
        generateEndpointId(input.providerId);

      const resolvedCapabilities = resolveEndpointCapabilities({
        providerId: input.providerId.trim(),
        baseUrl: input.baseUrl.trim(),
        wsBaseUrl: input.wsBaseUrl?.trim() || undefined,
        capabilities: input.capabilities,
      });

      const candidate: EndpointConfig = EndpointConfigSchema.parse({
        id: candidateId,
        providerId: input.providerId.trim(),
        name: input.name.trim(),
        baseUrl: input.baseUrl.trim(),
        ...(input.wsBaseUrl?.trim()
          ? { wsBaseUrl: input.wsBaseUrl.trim() }
          : {}),
        model: input.model.trim(),
        requiresApiKey: input.requiresApiKey,
        isActive: input.isActive ?? true,
        capabilities: resolvedCapabilities,
        updatedAt: nowIso,
      });

      const { savedConfig, rotated, previousEndpointId } =
        await persistEndpointConfig(candidate, existing);

      // 若轮换的是当前独立绑定的语音端点，同步更新或解绑 voiceEndpointId 防止悬空
      if (rotated && previousEndpointId) {
        const currentPrefs = await deps.endpointConfigStore.getVoicePreferences();
        if (currentPrefs.voiceEndpointId === previousEndpointId) {
          const nextCaps = resolveEndpointCapabilities(savedConfig);
          const stillSupportsVoice = nextCaps.some((capability) => capability !== 'text');
          await deps.endpointConfigStore.setActiveVoiceEndpoint(
            stillSupportsVoice ? savedConfig.id : null
          );
        }
      }

      const hasApiKey = await applyApiKeyUpdate(savedConfig.id, input.apiKey);

      return {
        config: savedConfig,
        rotated,
        previousEndpointId,
        hasApiKey,
      };
    };

  const saveVoiceEndpointConfig = async (
    input: SaveVoiceEndpointConfigInput
  ): Promise<SaveVoiceEndpointConfigResult> => {
      const currentPrefs = normalizeVoicePreferences(
        await deps.endpointConfigStore.getVoicePreferences()
      );
      const trimmedId = input.id?.trim();
      const existing = trimmedId
        ? await deps.endpointConfigStore.getEndpoint(trimmedId)
        : null;
      const requestedProvider = input.providerId?.trim() || existing?.providerId || '';
      const usesOpenAIRealtime = requestedProvider.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID;
      const editingExisting = existing &&
        (existing.providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID) === usesOpenAIRealtime
        ? existing
        : null;

      if (usesOpenAIRealtime) {
        if (input.alsoActivateForText) throw new Error(OPENAI_VOICE_SETTINGS_MESSAGE);
      }

      const isBindExistingOnly =
        Boolean(trimmedId) &&
        input.baseUrl === undefined &&
        input.model === undefined &&
        input.providerId === undefined &&
        (!usesOpenAIRealtime || (input.wsBaseUrl === undefined && input.requiresApiKey === undefined));

      let savedConfig: EndpointConfig;
      let rotated = false;
      let previousEndpointId: string | null = null;
      let capabilities: EndpointCapability[];
      let effectiveChannel: VoiceChannelPreference;

      if (isBindExistingOnly) {
        if (!existing) {
          throw new Error(`找不到指定的语音端点配置：${trimmedId}`);
        }
        capabilities = resolveEndpointCapabilities({
          ...existing,
          capabilities: input.capabilities ?? existing.capabilities,
        });
        effectiveChannel = nextVoiceEndpointChannel(input.targetChannel, currentPrefs.channel, capabilities);
        assertVoiceEndpointCompatibility({
          endpointName: existing.name,
          capabilities,
          channel: effectiveChannel,
        });
        const issue = usesOpenAIRealtime
          ? openAIRealtimeEndpointIssue(existing)
          : capabilities.includes('gemini_live')
            ? liveDestination(existing.baseUrl, existing.wsBaseUrl).issue
            : null;
        if (issue) throw new Error(issue);
        if (usesOpenAIRealtime && input.apiKey?.trim()) {
          const credIssue = isOpenAIRealtimeDirectEndpoint(existing)
            ? openAIRealtimeDirectApiKeyIssue(input.apiKey)
            : openAIRealtimeBrokerAccessCodeIssue(input.apiKey);
          if (credIssue) throw new Error(credIssue);
        }
        savedConfig = existing;
      } else {
        const providerId = usesOpenAIRealtime ? OPENAI_REALTIME_PROVIDER_ID : requestedProvider;
        const name = input.name?.trim() || editingExisting?.name || '';
        const baseUrl = input.baseUrl?.trim() || editingExisting?.baseUrl || '';
        const wsBaseUrl =
          input.wsBaseUrl !== undefined
            ? input.wsBaseUrl.trim() || undefined
            : editingExisting?.wsBaseUrl;
        const model = input.model?.trim() || editingExisting?.model ||
          (usesOpenAIRealtime ? OPENAI_REALTIME_MODEL : '');
        const requiresApiKey =
          input.requiresApiKey ?? editingExisting?.requiresApiKey ?? true;

        if (!providerId || !name || !baseUrl || !model) {
          throw new Error(
            '请完整填写语音端点的服务商、名称、Base URL 与模型名称。'
          );
        }

        capabilities = resolveEndpointCapabilities({
          providerId,
          baseUrl,
          wsBaseUrl,
          capabilities: input.capabilities,
        });
        effectiveChannel = nextVoiceEndpointChannel(input.targetChannel, currentPrefs.channel, capabilities);

        assertVoiceEndpointCompatibility({
          endpointName: name,
          capabilities,
          channel: effectiveChannel,
        });

        const nowIso = getNowIsoUtc(clock);
        const candidateId =
          editingExisting?.id ?? (!existing ? trimmedId : undefined) ?? generateEndpointId(providerId);

        // 仅保存语音端点时绝不覆盖当前文字激活端点（除非显式传入 alsoActivateForText: true）
        const preserveTextActive =
          input.alsoActivateForText === true
            ? true
            : (editingExisting?.isActive ?? false);

        const candidate: EndpointConfig = {
          id: candidateId,
          providerId,
          name,
          baseUrl,
          ...(wsBaseUrl ? { wsBaseUrl } : {}),
          model,
          requiresApiKey,
          isActive: preserveTextActive,
          capabilities,
          updatedAt: nowIso,
        };

        const issue = usesOpenAIRealtime
          ? openAIRealtimeEndpointIssue(candidate)
          : capabilities.includes('gemini_live')
            ? liveDestination(baseUrl, wsBaseUrl).issue
            : serviceAddressIssue(baseUrl, 'voice') ?? (wsBaseUrl ? serviceAddressIssue(wsBaseUrl, 'socket') : null);
        if (issue) throw new Error(issue);
        if (usesOpenAIRealtime && input.apiKey?.trim()) {
          const credIssue = isOpenAIRealtimeDirectEndpoint(candidate)
            ? openAIRealtimeDirectApiKeyIssue(input.apiKey)
            : openAIRealtimeBrokerAccessCodeIssue(input.apiKey);
          if (credIssue) throw new Error(credIssue);
        }
        const persisted = await persistEndpointConfig(EndpointConfigSchema.parse(candidate), editingExisting);
        savedConfig = persisted.savedConfig;
        rotated = persisted.rotated;
        previousEndpointId = persisted.previousEndpointId;
      }

      const hasApiKey = await applyApiKeyUpdate(savedConfig.id, input.apiKey);

      // 局部 patch 仅更新绑定端点（及显式传入的目标通道），绝不回写旧缓存的 allowUserNoteInVoiceTools
      const voicePrefsPatch: Partial<VoicePreferences> = {
        voiceEndpointId: savedConfig.id,
        ...(input.targetChannel !== undefined || effectiveChannel !== currentPrefs.channel
          ? { channel: effectiveChannel }
          : {}),
      };
      const persistedPrefs = await applyVoicePreferencesPatch(voicePrefsPatch);

      return {
        config: savedConfig,
        rotated,
        previousEndpointId,
        hasApiKey,
        capabilities,
        voicePreferences: persistedPrefs,
      };
    };

  return {
    loadSettingsState,
    getVoiceEndpointState,
    saveEndpointAndKey,
    saveVoiceEndpointConfig,

    async setActiveEndpoint(endpointId: string): Promise<SettingsStateSnapshot> {
      const endpoint = await deps.endpointConfigStore.getEndpoint(endpointId);
      if (endpoint?.providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID) {
        throw new Error(OPENAI_VOICE_SETTINGS_MESSAGE);
      }
      await deps.endpointConfigStore.setActiveEndpoint(endpointId);
      return loadSettingsState();
    },

    async clearEndpointApiKey(endpointId: string): Promise<void> {
      await deps.secretStore.deleteApiKey(endpointId);
    },

    async saveVoicePreferences(
      prefs: Partial<VoicePreferences>
    ): Promise<VoicePreferences> {
      if (typeof prefs.voiceEndpointId === 'string') {
        const endpoint = await deps.endpointConfigStore.getEndpoint(
          prefs.voiceEndpointId
        );
        if (!endpoint) {
          throw new Error(
            `找不到指定的语音端点配置，无法保存偏好：${prefs.voiceEndpointId}`
          );
        }
        if (prefs.channel === undefined) {
          const current = await deps.endpointConfigStore.getVoicePreferences();
          const capabilities = resolveEndpointCapabilities(endpoint);
          const channel = nextVoiceEndpointChannel(undefined, current.channel, capabilities);
          if (channel !== current.channel) return applyVoicePreferencesPatch({ ...prefs, channel });
        }
      }

      return applyVoicePreferencesPatch(prefs);
    },

    async getChannelDiagnostics(options?: {
      platform?: 'web' | 'ios' | 'android';
    }): Promise<ChannelDiagnostics> {
      const [textEndpoint, voiceEndpoint, rawVoicePrefs] = await Promise.all([
        deps.endpointConfigStore.getActiveEndpoint(),
        deps.endpointConfigStore.getActiveVoiceEndpoint(),
        deps.endpointConfigStore.getVoicePreferences(),
      ]);

      const voicePrefs = normalizeVoicePreferences(rawVoicePrefs);
      const [hasTextKey, hasVoiceKey] = await Promise.all([
        textEndpoint
          ? deps.secretStore.hasApiKey(textEndpoint.id)
          : Promise.resolve(false),
        voiceEndpoint
          ? deps.secretStore.hasApiKey(voiceEndpoint.id)
          : Promise.resolve(false),
      ]);

      // 1. 文字通道诊断
      let text: TextChannelDiagnostic;
      if (!textEndpoint) {
        text = {
          status: 'unconfigured',
          ready: false,
          label: '未配置文字端点',
          detail:
            '配置文字服务后，可以在线问答、进行文字练习和生成复盘。',
          endpointId: null,
          endpointName: null,
          providerId: null,
          hasApiKey: false,
        };
      } else if (textEndpoint.requiresApiKey && !hasTextKey) {
        text = {
          status: 'missing_api_key',
          ready: false,
          label: `缺少 API Key · ${textEndpoint.name}`,
          detail: `已选择文字端点「${textEndpoint.name}」，还需要填写 API 密钥。`,
          endpointId: textEndpoint.id,
          endpointName: textEndpoint.name,
          providerId: textEndpoint.providerId,
          hasApiKey: false,
        };
      } else {
        text = {
          status: 'ready',
          ready: true,
          label: `文字通道就绪 · ${textEndpoint.name}`,
          detail: `文字对练、知识库军师、动态情景与复盘将使用「${textEndpoint.name}」（${textEndpoint.model}）。`,
          endpointId: textEndpoint.id,
          endpointName: textEndpoint.name,
          providerId: textEndpoint.providerId,
          hasApiKey: hasTextKey,
        };
      }

      // 2. 语音通道诊断：与 bootstrap.createDefaultVoiceProviderResolver 共用领域层唯一决策函数
      const voiceCaps = voiceEndpoint
        ? resolveEndpointCapabilities(voiceEndpoint)
        : [];
      const platform = options?.platform ?? deps.voiceRuntime?.platform ?? detectDiagnosticPlatform();
      const decision = resolveVoiceRoutingDecision({
        voicePreferences: voicePrefs,
        voiceEndpoint,
        voiceEndpointHasApiKey: hasVoiceKey,
        textEndpoint,
        platform,
        nativeSupportsPcmStreaming: deps.voiceRuntime?.platform === platform &&
          deps.voiceRuntime.nativeSupportsPcmStreaming,
      });

      let voiceStatus: VoiceChannelStatus;
      if (voicePrefs.channel === 'device_speech') {
        voiceStatus = 'device_offline';
      } else if (decision.canStartOnline && decision.effectiveTransport === OPENAI_REALTIME_TRANSPORT) {
        voiceStatus = 'openai_realtime_ready';
      } else if (
        decision.canStartOnline &&
        decision.effectiveTransport === 'gemini_live'
      ) {
        voiceStatus = 'gemini_live_ready';
      } else if (
        decision.canStartOnline &&
        decision.effectiveTransport === 'turn_audio'
      ) {
        voiceStatus = 'turn_audio_ready';
      } else if (!voiceEndpoint) {
        voiceStatus = 'unconfigured';
      } else if (
        decision.statusLabel.startsWith('协议不兼容') ||
        (voiceCaps.includes(OPENAI_REALTIME_TRANSPORT) &&
          platform !== 'web' &&
          (platform !== 'android' || deps.voiceRuntime?.nativeSupportsPcmStreaming !== true))
      ) {
        voiceStatus = 'protocol_incompatible';
      } else {
        voiceStatus = 'missing_api_key';
      }

      const voice: VoiceChannelDiagnostic = {
        status: voiceStatus,
        realtimeReady: decision.canStartOnline,
        offlineAvailable: true,
        effectiveTransport:
          decision.blockedCode !== null ? null : decision.effectiveTransport,
        preferredChannel: voicePrefs.channel,
        label: decision.statusLabel,
        detail: decision.detail,
        endpointId: voiceEndpoint?.id ?? null,
        endpointName: voiceEndpoint?.name ?? null,
        providerId: voiceEndpoint?.providerId ?? null,
        hasApiKey: hasVoiceKey,
        capabilities: voiceCaps,
        blockedCode: decision.blockedCode,
        blockedReason: decision.blockedReason,
        routingDecision: decision,
      };

      return { text, voice };
    },

    async testEndpointConnection(
      input?: TestEndpointConnectionInput
    ): Promise<LLMConnectionTestResult> {
      let targetEndpoint: EndpointConfig | null = null;
      if (input?.endpointId) {
        targetEndpoint = await deps.endpointConfigStore.getEndpoint(
          input.endpointId
        );
      } else if (!input?.baseUrl) {
        targetEndpoint = await deps.endpointConfigStore.getActiveEndpoint();
      }

      const baseUrl = input?.baseUrl?.trim() || targetEndpoint?.baseUrl || '';
      const model = input?.model?.trim() || targetEndpoint?.model || '';
      const requiresApiKey =
        input?.requiresApiKey ?? targetEndpoint?.requiresApiKey ?? true;

      if (!baseUrl || !model) {
        return {
          ok: false,
          latencyMs: 0,
          errorCode: 'BAD_REQUEST',
          message: '请先填写完整的 Base URL 与模型名称后再测试连接。',
        };
      }

      const error = (message: string): LLMConnectionTestResult => ({
        ok: false, latencyMs: 0, errorCode: 'BAD_REQUEST', message,
      });
      const providerId = input?.providerId?.trim() || targetEndpoint?.providerId || 'custom';
      if (
        providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID ||
        targetEndpoint?.providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID
      ) return error(OPENAI_VOICE_SETTINGS_MESSAGE);
      const issue = serviceAddressIssue(baseUrl, 'text', requiresApiKey || !!input?.apiKey?.trim());
      if (issue) return error(issue);
      // A draft may name an existing endpoint. Never attach its secret to a different request.
      const matching = targetEndpoint &&
        targetEndpoint.providerId === providerId &&
        targetEndpoint.baseUrl.trim() === baseUrl &&
        targetEndpoint.model.trim() === model &&
        targetEndpoint.requiresApiKey === requiresApiKey;
      let apiKey: string | null = null;
      if (input?.apiKey !== undefined) {
        apiKey = input.apiKey?.trim() || null;
      } else if (targetEndpoint && matching) {
        apiKey = await deps.secretStore.getApiKey(targetEndpoint.id);
      } else if (targetEndpoint) {
        return error('服务或模型已更改，请重新填写密钥。');
      }
      if (requiresApiKey && !apiKey) return error('请填写此服务的 API 密钥。');
      if (apiKey && !baseUrl.startsWith('https://')) return error('请通过 HTTPS 使用密钥。');

      const probeConfig: EndpointConfig = {
        id: targetEndpoint?.id ?? 'probe-endpoint',
        providerId,
        name: targetEndpoint?.name ?? '连接探测',
        baseUrl,
        model,
        requiresApiKey,
        isActive: false,
        updatedAt: getNowIsoUtc(clock),
      };

      const provider = deps.createLLMProvider
        ? deps.createLLMProvider(probeConfig, apiKey)
        : new OpenAICompatibleProvider({
            id: probeConfig.id,
            baseUrl: probeConfig.baseUrl,
            model: probeConfig.model,
            apiKey,
            requiresApiKey: probeConfig.requiresApiKey,
          });

      return provider.testConnection({
        timeoutMs: input?.timeoutMs,
        signal: input?.signal,
      });
    },

    async listAvailableModels(
      input: ListAvailableModelsInput
    ): Promise<FetchAvailableModelsResult> {
      let targetEndpoint: EndpointConfig | null = null;
      if (input.endpointId?.trim()) {
        targetEndpoint = await deps.endpointConfigStore.getEndpoint(
          input.endpointId.trim()
        );
      } else if (!input.baseUrl?.trim()) {
        targetEndpoint =
          input.channel === 'voice'
            ? await deps.endpointConfigStore.getActiveVoiceEndpoint()
            : await deps.endpointConfigStore.getActiveEndpoint();
      }

      const baseUrl = input.baseUrl?.trim() || targetEndpoint?.baseUrl || '';
      const wsBaseUrl =
        input.wsBaseUrl !== undefined
          ? input.wsBaseUrl.trim()
          : (targetEndpoint?.wsBaseUrl ?? '').trim();
      const providerId =
        input.providerId?.trim() || targetEndpoint?.providerId || 'custom';
      const requiresApiKey =
        input.requiresApiKey ?? targetEndpoint?.requiresApiKey ?? true;

      const fail = (
        message: string,
        errorCode: FetchAvailableModelsResult['errorCode'] = 'BAD_REQUEST'
      ): FetchAvailableModelsResult => ({
        ok: false,
        models: [],
        source: null,
        latencyMs: 0,
        message,
        errorCode,
      });

      const isOpenAIRealtimeReq =
        providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID ||
        targetEndpoint?.providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID;
      if (isOpenAIRealtimeReq) {
        const directCheck = isOpenAIRealtimeDirectEndpoint({
          baseUrl,
          wsBaseUrl: wsBaseUrl || undefined,
        });
        if (!directCheck) {
          return fail(`OpenAI Realtime 凭证服务使用 ${OPENAI_REALTIME_MODEL}。`);
        }
      }

      if (!baseUrl) {
        return fail('请先填写服务地址（Base URL）后再获取可用模型。');
      }

      if (input.channel === 'voice') {
        if (isOpenAIRealtimeReq) {
          const issue = openAIRealtimeEndpointIssue({
            baseUrl,
            wsBaseUrl: wsBaseUrl || undefined,
            model: OPENAI_REALTIME_MODEL,
            requiresApiKey,
            isActive: false,
          });
          if (issue) return fail(issue);
        } else {
          const dest = liveDestination(baseUrl, wsBaseUrl || undefined);
          if (dest.issue) return fail(dest.issue);
        }
      } else {
        const issue = serviceAddressIssue(
          baseUrl,
          'text',
          requiresApiKey || Boolean(input.apiKey?.trim())
        );
        if (issue) return fail(issue);
      }

      const matchingHost = Boolean(
        targetEndpoint &&
          targetEndpoint.providerId === providerId &&
          targetEndpoint.baseUrl.trim() === baseUrl &&
          targetEndpoint.requiresApiKey === requiresApiKey &&
          (input.channel !== 'voice' ||
            (targetEndpoint.wsBaseUrl ?? '').trim() === wsBaseUrl)
      );

      let apiKey: string | null = null;
      if (input.apiKey !== undefined) {
        apiKey = input.apiKey?.trim() || null;
      } else if (targetEndpoint && matchingHost) {
        apiKey = await deps.secretStore.getApiKey(targetEndpoint.id);
      } else if (targetEndpoint) {
        return fail('服务地址已更改，请重新填写密钥后再获取可用模型。');
      }

      return fetchAvailableModels({
        channel: input.channel,
        providerId,
        baseUrl,
        apiKey,
        requiresApiKey,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
        fetchImpl: input.fetchImpl,
      });
    },

    async switchEndpointModel(
      input: SwitchEndpointModelInput
    ): Promise<SwitchEndpointModelResult> {
      const cleanId = input.endpointId.trim();
      const cleanModel = input.model.trim();
      if (!cleanModel || cleanModel.length > 160) {
        throw new Error('模型名称不能为空且不能超过 160 个字符。');
      }
      const existing = await deps.endpointConfigStore.getEndpoint(cleanId);
      if (!existing) {
        throw new Error('找不到当前服务配置，请刷新设置页后重试。');
      }
      if (existing.providerId.toLowerCase() === OPENAI_REALTIME_PROVIDER_ID) {
        if (!isOpenAIRealtimeDirectEndpoint(existing) && cleanModel !== OPENAI_REALTIME_MODEL) {
          throw new Error(`OpenAI Realtime 凭证服务使用 ${OPENAI_REALTIME_MODEL}。`);
        }
        const mIssue = openAIRealtimeModelIssue(cleanModel);
        if (mIssue) throw new Error(mIssue);
      }
      if (existing.model.trim() === cleanModel) {
        return {
          config: existing,
          rotated: false,
          previousEndpointId: null,
          hasApiKey: await deps.secretStore.hasApiKey(existing.id),
        };
      }
      const savedKey = await deps.secretStore.getApiKey(existing.id);

      const [activeText, activeVoice] = await Promise.all([
        deps.endpointConfigStore.getActiveEndpoint(),
        deps.endpointConfigStore.getActiveVoiceEndpoint(),
      ]);
      const isShared = Boolean(
        activeText &&
          activeVoice &&
          activeText.id === activeVoice.id &&
          existing.id === activeText.id
      );

      if (input.channel === 'voice') {
        const res = await saveVoiceEndpointConfig({
          id: isShared ? undefined : existing.id,
          providerId: existing.providerId,
          name: existing.name,
          baseUrl: existing.baseUrl,
          wsBaseUrl: existing.wsBaseUrl,
          model: cleanModel,
          requiresApiKey: existing.requiresApiKey,
          capabilities: existing.capabilities,
          alsoActivateForText: false,
          ...(savedKey ? { apiKey: savedKey } : {}),
        });
        return {
          config: res.config,
          rotated: res.rotated,
          previousEndpointId: res.previousEndpointId,
          hasApiKey: res.hasApiKey,
        };
      }

      const res = await saveEndpointAndKey({
        id: isShared ? undefined : existing.id,
        providerId: existing.providerId,
        name: existing.name,
        baseUrl: existing.baseUrl,
        ...(isShared
          ? {}
          : existing.wsBaseUrl
            ? { wsBaseUrl: existing.wsBaseUrl }
            : {}),
        model: cleanModel,
        requiresApiKey: existing.requiresApiKey,
        isActive: true,
        capabilities: isShared ? ['text'] : existing.capabilities,
        ...(savedKey ? { apiKey: savedKey } : {}),
      });
      return {
        config: res.config,
        rotated: res.rotated,
        previousEndpointId: res.previousEndpointId,
        hasApiKey: res.hasApiKey,
      };
    },

    async exportAppBackup(
      options?: ExportAppBackupOptions
    ): Promise<ExportBackupResult> {
      const rawSnapshot = await deps.repository.exportSnapshot({ omitAudio: options?.omitAudio });
      const knowledgeIdSet = new Set(
        rawSnapshot.tables.knowledge_items.map((item) => item.id)
      );
      const archivedKnowledgeIds = rawSnapshot.tables.reward_events
        .filter(ev => ev.sourceType === 'knowledge' && !knowledgeIdSet.has(ev.sourceId))
        .map(ev => ev.sourceId);
      const comicAssets = options?.omitComicAssets ? [] : await exportComicAssets(rawSnapshot.tables.knowledge_items);
      const candidateSnapshot: BackupSnapshot = {
        ...rawSnapshot,
        ...(archivedKnowledgeIds.length ? { archivedKnowledgeIds } : {}),
        ...(comicAssets.length ? { comicAssets } : {}),
        ...(options?.readingState ? { readingState: options.readingState } : {}),
      };
      // Validate once before serialization. Parsing a second copy of a large audio archive
      // can exhaust the JS heap on devices with limited memory.
      const snapshot = prepareBackupExport(candidateSnapshot);
      const json = JSON.stringify(snapshot, null, 2);
      return {
        json,
        snapshot,
        notice: BACKUP_EXPORT_NOTICE,
      };
    },

    async importAppBackup(
      rawJsonOrSnapshot: string | BackupSnapshot
    ): Promise<ImportBackupResult> {
      const validation =
        typeof rawJsonOrSnapshot === 'string'
          ? parseBackupSnapshotJson(rawJsonOrSnapshot)
          : validateBackupSnapshot(rawJsonOrSnapshot);

      if (!validation.ok) {
        return {
          ok: false,
          message: validation.message,
          issues: validation.issues,
        };
      }

      const { tables } = validation.snapshot;
      const { snapshot, cleanupFailed } = await restoreSnapshotWithComics(deps.repository, {
        ...validation.snapshot,
        tables: { ...tables, voice_sessions: tables.voice_sessions.map(archivedCall) },
      });

      const tableCounts: Record<string, number> = {};
      for (const [tableName, rows] of Object.entries(
        snapshot.tables
      )) {
        tableCounts[tableName] = rows.length;
      }

      return {
        ok: true,
        snapshot,
        ...(cleanupFailed ? { cleanupFailed } : {}),
        tableCounts,
        readingState: validation.snapshot.readingState ?? null,
        hasReadingState: validation.hasReadingState,
      };
    },
  };
}
