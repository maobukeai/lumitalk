/**
 * 晴语（LumiTalk）v2.0 跨平台运行时装配入口（Bootstrap）
 *
 * 按宿主平台自动装配 11 表仓储、密钥隔离层、语音多通道引擎与音频桥接：
 * - Web (`Platform.OS === 'web'`)：
 *   `IndexedDbRepository` + `MemorySecretStore` + `GeminiLiveVoiceProvider` / `TurnAudioVoiceProvider` / `DeviceSpeechVoiceProvider` + `WebAudioBridge`
 * - Native (`ios` / `android`)：
 *   `SqliteRepository(createExpoSqliteDriver)` + `NativeSecureSecretStore` + `TurnAudioVoiceProvider` / `GeminiLiveVoiceProvider` / `DeviceSpeechVoiceProvider`
 *
 * 单例访问：`getAppRuntime()`；测试可调用 `createAppRuntime(overrides)` 或 `resetAppRuntimeForTests()`。
 */

import {
  createAppServices,
  createBookSourceUseCases,
  type AppServices,
  type BookSourceUseCases,
  type ClockFn,
  type DefaultBookSourceSeed,
  type IdGeneratorFn,
  type VoiceProviderResolution,
  type VoiceProviderResolutionInput,
  type VoiceProviderResolver,
} from './application';
import { GOOGLE_CHAT_MODEL } from './content/googleModels';
import { archiveAbandonedCalls } from './application/archiveVoice';
import {
  resolveGeminiLiveVoiceIdForScenario,
  resolveOpenAIRealtimeVoiceForScenario,
} from './domain/speechFormatting';
import {
  isOpenAIRealtimeDirectEndpoint,
  liveDestination,
  openAIRealtimeBrokerAccessCodeIssue,
  openAIRealtimeDirectApiKeyIssue,
  openAIRealtimeEndpointIssue,
} from './domain/serviceAddress';
import { OPENAI_REALTIME_PROVIDER_ID, OPENAI_REALTIME_TRANSPORT, type EndpointConfig } from './domain/types';
import {
  resolveEndpointVoiceCapabilities,
  resolveVoiceRoutingDecision,
} from './domain/voiceSessionEngine';
import { LocalOfflineCoach } from './infrastructure/ai/offlineCoach';
import { OpenAICompatibleProvider } from './infrastructure/ai/openaiProvider';
import {
  LocalBookSourceStore,
  type BookSourceFetchLike,
  type BookSourceStore,
} from './infrastructure/bookSource';
import { IndexedDbRepository } from './infrastructure/database/indexedDbRepository';
import {
  createExpoSqliteDriver,
  SqliteRepository,
} from './infrastructure/database/sqliteRepository';
import { getNativePrefsStorage } from './infrastructure/storage/nativePrefsStorage';
import {
  createBrowserLocalStorage,
  createMemoryKeyValueStorage,
  createWebDefaultSecretStore,
  LocalEndpointConfigStore,
  MemorySecretStore,
  NativeSecureSecretStore,
} from './infrastructure/storage/secretStore';
import {
  tryLoadNativeSecureStore,
  tryLoadNativeSqliteDb,
} from './platform/nativeModules';
import { DeviceSpeechVoiceProvider } from './infrastructure/voice/deviceSpeechVoiceProvider';
import {
  DEFAULT_GEMINI_LIVE_HOST,
  DEFAULT_GEMINI_LIVE_MODEL,
  GeminiLiveVoiceProvider,
  isGeminiProviderId,
  isValidWebSocketUrl,
  resolveEffectiveTextModelForEndpoint,
  VoiceEndpointMismatchError,
} from './infrastructure/voice/geminiLiveVoiceProvider';

export { resolveEffectiveTextModelForEndpoint };
import { NativeAudioBridge } from './infrastructure/voice/nativeAudioBridge';
import { OpenAIRealtimeVoiceProvider } from './infrastructure/voice/openaiRealtimeVoiceProvider';
import {
  DEFAULT_TURN_AUDIO_BASE_URL,
  TurnAudioVoiceProvider,
} from './infrastructure/voice/turnAudioVoiceProvider';
import {
  WebAudioBridge,
  type AudioBridge,
} from './infrastructure/voice/webAudioBridge';
import type { LLMProvider, OfflineCoach } from './ports/coach';
import type { AppRepository } from './ports/repository';
import type { EndpointConfigStore, SecretStore } from './ports/secretStore';

export type RuntimePlatform = 'web' | 'ios' | 'android';

export interface AppRuntimeServices extends AppServices {
  readonly bookSource: BookSourceUseCases;
}

export interface AppRuntime {
  readonly platform: RuntimePlatform;
  readonly repository: AppRepository;
  readonly secretStore: SecretStore;
  readonly endpointConfigStore: EndpointConfigStore;
  readonly bookSourceStore: BookSourceStore;
  readonly offlineCoach: OfflineCoach;
  readonly audioBridge: AudioBridge | null;
  readonly services: AppRuntimeServices;
  /** 幂等初始化数据库建表与版本迁移清理 */
  initialize(): Promise<void>;
  /** 释放资源（测试清理或登出重置） */
  dispose(): Promise<void>;
}

export interface CreateAppRuntimeOptions {
  requireConnectedAI?: boolean;
  platform?: RuntimePlatform;
  repository?: AppRepository;
  secretStore?: SecretStore;
  endpointConfigStore?: EndpointConfigStore;
  bookSourceStore?: BookSourceStore;
  bookSourceFetch?: BookSourceFetchLike;
  defaultBookSource?: DefaultBookSourceSeed | null;
  offlineCoach?: OfflineCoach;
  audioBridge?: AudioBridge | null;
  createLLMProvider?: (
    config: EndpointConfig,
    apiKey: string | null
  ) => LLMProvider;
  resolveVoiceProvider?: VoiceProviderResolver;
  clock?: ClockFn;
  idGenerator?: IdGeneratorFn;
}

/**
 * 从本机 `.env.local` 读取可选的自用默认书源（仅限非敏感地址与名称，绝不读取任何密钥/Token）。
 * 静态属性访问以便 Expo Metro 在打包期自动内联 `EXPO_PUBLIC_*`；在 Vitest 下默认跳过避免污染离线单测。
 */
export function resolveEnvDefaultBookSource(): DefaultBookSourceSeed | null {
  // 仅在 Node/Vitest 环境中跳过，避免开发者本机 .env.local 污染自动化单测
  if (typeof process !== 'undefined' && process.env && process.env.VITEST) {
    return null;
  }
  // 直接静态读取以让 Expo Metro 在 Web/Android/iOS 编译期替换为字符串字面量，
  // 避免浏览器运行时因 typeof process === 'undefined' 提前返回 null（绝不读取任何密钥/Token）
  let rawUrl = '';
  let rawName = '';
  try {
    rawUrl = (process.env.EXPO_PUBLIC_DEFAULT_BOOK_SOURCE_URL ?? '').trim();
    rawName = (process.env.EXPO_PUBLIC_DEFAULT_BOOK_SOURCE_NAME ?? '').trim();
  } catch {
    return null;
  }
  if (!rawUrl) {
    return null;
  }
  return {
    name: rawName || '我的在线书架',
    catalogUrl: rawUrl,
  };
}

/** 安全探测当前运行平台，同时兼容 Expo Metro (Web/iOS/Android) 与 Vitest Node 环境 */
export function detectRuntimePlatform(): RuntimePlatform {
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
    // 非 React Native 宿主（例如 Vitest Node）安全降级
  }

  return 'web';
}

/**
 * 严格判定端点是否声明支持指定在线语音协议（复用领域层唯一权威能力解析，阻断纯文字端点密钥发往 Google）。
 */
export function endpointSupportsVoiceTransport(
  endpoint: EndpointConfig | null | undefined,
  transport: 'gemini_live' | 'turn_audio' | typeof OPENAI_REALTIME_TRANSPORT
): boolean {
  if (!endpoint) return false;
  const caps = resolveEndpointVoiceCapabilities(endpoint);
  return caps.includes(transport);
}

export function createDefaultVoiceProviderResolver(params: {
  platform: RuntimePlatform;
  endpointConfigStore: EndpointConfigStore;
  secretStore: SecretStore;
  offlineCoach: OfflineCoach;
  audioBridge: AudioBridge | null;
}): (
  options: VoiceProviderResolutionInput
) => Promise<VoiceProviderResolution> {
  return async ({
    requestedTransport,
    activeEndpoint,
    apiKey,
    scenarioRole,
    dimension,
  }): Promise<VoiceProviderResolution> => {
    const [prefs, dedicatedVoiceEndpoint, textEndpoint] = await Promise.all([
      params.endpointConfigStore.getVoicePreferences(),
      params.endpointConfigStore.getActiveVoiceEndpoint(),
      params.endpointConfigStore.getActiveEndpoint(),
    ]);

    const buildDeviceSpeech = (): VoiceProviderResolution => ({
      provider: new DeviceSpeechVoiceProvider({
        offlineCoach: params.offlineCoach,
      }),
      endpointId: null,
    });

    // 仅解析独立绑定的语音端点密钥，严禁从文字端点串用或静默借用密钥
    let voiceKey: string | null = null;
    if (dedicatedVoiceEndpoint) {
      const storedKey = await params.secretStore.getApiKey(
        dedicatedVoiceEndpoint.id
      );
      if (storedKey && storedKey.trim().length > 0) {
        voiceKey = storedKey.trim();
      } else if (
        dedicatedVoiceEndpoint.providerId !== OPENAI_REALTIME_PROVIDER_ID &&
        activeEndpoint &&
        activeEndpoint.id === dedicatedVoiceEndpoint.id &&
        apiKey &&
        apiKey.trim().length > 0
      ) {
        voiceKey = apiKey.trim();
      }
    }

    // 与 settingsUseCases.getChannelDiagnostics 共用领域层唯一路由决策函数
    const decision = resolveVoiceRoutingDecision({
      requestedChannel: requestedTransport ?? null,
      voicePreferences: prefs,
      voiceEndpoint: dedicatedVoiceEndpoint,
      voiceEndpointHasApiKey: Boolean(voiceKey && voiceKey.length > 0),
      textEndpoint: textEndpoint ?? activeEndpoint ?? null,
      platform: params.platform,
      nativeSupportsPcmStreaming: params.audioBridge?.supportsPcmStreaming === true,
    });

    if (decision.blockedCode !== null) {
      throw new VoiceEndpointMismatchError(
        decision.blockedReason ?? decision.detail,
        decision.blockedCode
      );
    }

    if (
      !decision.canStartOnline ||
      decision.effectiveTransport === 'device_speech' ||
      !decision.selectedEndpoint
    ) {
      return buildDeviceSpeech();
    }

    const endpoint = decision.selectedEndpoint;

    if (decision.effectiveTransport === OPENAI_REALTIME_TRANSPORT) {
      const isDirect = isOpenAIRealtimeDirectEndpoint(endpoint);
      const credIssue = isDirect
        ? openAIRealtimeDirectApiKeyIssue(voiceKey ?? '')
        : openAIRealtimeBrokerAccessCodeIssue(voiceKey ?? '');
      const issue = openAIRealtimeEndpointIssue(endpoint) ?? credIssue;
      if (issue) throw new VoiceEndpointMismatchError(issue);
      if (!params.audioBridge?.playTrackedAudioChunk || !params.audioBridge.interruptPlaybackAndGetFrames ||
          params.audioBridge.supportsTrackedPcmPlayback === false) {
        throw new VoiceEndpointMismatchError(
          params.platform === 'web'
            ? '当前网页音频桥未就绪，请刷新页面后重试 OpenAI 实时语音。'
            : '当前 Android 安装包需要更新后才能使用 OpenAI 实时语音。'
        );
      }
      const fetchImpl =
        !isDirect && params.platform !== 'web'
          ? (await import('expo/fetch')).fetch
          : undefined;
      return {
        provider: new OpenAIRealtimeVoiceProvider({
          ...(isDirect
            ? {
                direct: true,
                baseUrl: endpoint.baseUrl,
                wsBaseUrl: endpoint.wsBaseUrl,
                model: endpoint.model,
                apiKey: voiceKey ?? '',
              }
            : {
                brokerUrl: endpoint.baseUrl,
                accessCode: voiceKey ?? '',
                model: endpoint.model,
              }),
          voice: resolveOpenAIRealtimeVoiceForScenario({
            preferredVoiceId: prefs.openAIRealtimeVoiceId,
            autoMatchRoleVoice: prefs.autoMatchRoleVoice === true,
            scenarioRole,
            dimension,
          }),
          ...(fetchImpl ? { fetchImpl } : {}),
          interruptPlayback: () => params.audioBridge?.interruptPlaybackAndGetFrames?.() ?? null,
        }),
        endpointId: endpoint.id,
      };
    }

    if (decision.effectiveTransport === 'gemini_live') {
      const destination = liveDestination(endpoint.baseUrl, endpoint.wsBaseUrl);
      if (destination.issue) throw new VoiceEndpointMismatchError(destination.issue);
      const hasValidWs = isValidWebSocketUrl(endpoint.wsBaseUrl);
      const rawModel = endpoint.model?.trim() ?? '';
      const isRestOrLegacyGeminiModel =
        !rawModel ||
        /^models\/gemini-live-2\.5-flash$/i.test(rawModel) ||
        /^gemini-live-2\.5-flash$/i.test(rawModel) ||
        /^(models\/)?gemini-(?:2\.5|3(?:\.\d)?|4(?:\.\d)?)-flash(?:-lite|-preview)?$/i.test(
          rawModel
        );
      const customLiveVoiceId = prefs.geminiLiveVoiceId?.trim() || '';
      const voiceName = resolveGeminiLiveVoiceIdForScenario({
        preferredVoiceName: prefs.geminiVoiceName,
        customVoiceId: customLiveVoiceId,
        autoMatchRoleVoice: prefs.autoMatchRoleVoice === true,
        scenarioRole,
        dimension,
      });
      return {
        provider: new GeminiLiveVoiceProvider({
          apiKey: voiceKey,
          awaitSetupComplete: true,
          providerId: endpoint.providerId,
          wsBaseUrl: hasValidWs ? endpoint.wsBaseUrl : undefined,
          host: hasValidWs ? undefined : DEFAULT_GEMINI_LIVE_HOST,
          model: isGeminiProviderId(endpoint.providerId)
            ? isRestOrLegacyGeminiModel
              ? DEFAULT_GEMINI_LIVE_MODEL
              : rawModel
            : undefined,
          voiceName,
          onInterrupt: () => {
            params.audioBridge?.interruptPlayback();
          },
        }),
        endpointId: endpoint.id,
      };
    }

    const isGeminiBase = Boolean(
      endpoint.baseUrl &&
        /generativelanguage\.googleapis\.com/i.test(endpoint.baseUrl)
    );
    const rawTurnModel = endpoint.model?.trim() ?? '';
    const turnAudioModel =
      isGeminiProviderId(endpoint.providerId) &&
      (!rawTurnModel || /native-audio|live/i.test(rawTurnModel))
        ? GOOGLE_CHAT_MODEL
        : rawTurnModel || GOOGLE_CHAT_MODEL;
    return {
      provider: new TurnAudioVoiceProvider({
        apiKey: voiceKey,
        providerId: endpoint.providerId,
        baseUrl: isGeminiBase
          ? DEFAULT_TURN_AUDIO_BASE_URL
          : endpoint.baseUrl || DEFAULT_TURN_AUDIO_BASE_URL,
        model: turnAudioModel,
      }),
      endpointId: endpoint.id,
    };
  };
}

export function createAppRuntime(
  options: CreateAppRuntimeOptions = {}
): AppRuntime {
  const platform = options.platform ?? detectRuntimePlatform();
  const offlineCoach = options.offlineCoach ?? new LocalOfflineCoach();

  let repository: AppRepository;
  let secretStore: SecretStore;
  let endpointConfigStore: EndpointConfigStore;
  let bookSourceStore: BookSourceStore;
  let audioBridge: AudioBridge | null;

  if (platform === 'web') {
    const platformStorage =
      createBrowserLocalStorage() ?? createMemoryKeyValueStorage();
    repository = options.repository ?? new IndexedDbRepository();
    secretStore = options.secretStore ?? createWebDefaultSecretStore();
    endpointConfigStore =
      options.endpointConfigStore ??
      new LocalEndpointConfigStore({
        storage: platformStorage,
      });
    bookSourceStore =
      options.bookSourceStore ??
      new LocalBookSourceStore({
        storage: platformStorage,
      });
    audioBridge =
      options.audioBridge !== undefined
        ? options.audioBridge
        : new WebAudioBridge();
  } else {
    if (options.repository) {
      repository = options.repository;
    } else {
      const nativeDb = tryLoadNativeSqliteDb('lumitalk_v2.db');
      if (!nativeDb) {
        throw new Error(
          '原生环境初始化 SQLite 失败：未检测到可用的 expo-sqlite 驱动。'
        );
      }
      repository = new SqliteRepository(createExpoSqliteDriver(nativeDb));
    }

    if (options.secretStore) {
      secretStore = options.secretStore;
    } else {
      const nativeSecureDriver = tryLoadNativeSecureStore();
      secretStore = nativeSecureDriver
        ? new NativeSecureSecretStore({ driver: nativeSecureDriver })
        : new MemorySecretStore();
    }

    const platformStorage = getNativePrefsStorage() ?? createMemoryKeyValueStorage();
    endpointConfigStore =
      options.endpointConfigStore ??
      new LocalEndpointConfigStore({
        storage: platformStorage,
      });
    bookSourceStore =
      options.bookSourceStore ??
      new LocalBookSourceStore({
        storage: platformStorage,
      });

    audioBridge =
      options.audioBridge !== undefined
        ? options.audioBridge
        : new NativeAudioBridge();
  }

  const createLLMProvider =
    options.createLLMProvider ??
    ((config: EndpointConfig, apiKey: string | null) => {
      const normalizedModel = resolveEffectiveTextModelForEndpoint(config);
      return new OpenAICompatibleProvider({
        id: config.id,
        baseUrl: config.baseUrl,
        model: normalizedModel,
        apiKey,
        requiresApiKey: config.requiresApiKey,
      });
    });

  const resolveVoiceProvider =
    options.resolveVoiceProvider ??
    createDefaultVoiceProviderResolver({
      platform,
      endpointConfigStore,
      secretStore,
      offlineCoach,
      audioBridge,
    });

  const baseServices = createAppServices({
    // Offline providers are retained for old data and explicit compatibility tests.
    requireConnectedAI: options.requireConnectedAI ?? true,
    voiceRuntime: {
      platform,
      nativeSupportsPcmStreaming: audioBridge?.supportsPcmStreaming === true,
    },
    repository,
    secretStore,
    endpointConfigStore,
    offlineCoach,
    createLLMProvider,
    resolveVoiceProvider,
    clock: options.clock,
    idGenerator: options.idGenerator,
  });

  const bookSource = createBookSourceUseCases({
    store: bookSourceStore,
    secretStore,
    repository,
    knowledgeUseCases: baseServices.knowledge,
    fetchImpl: options.bookSourceFetch,
    defaultBookSource:
      options.defaultBookSource !== undefined
        ? options.defaultBookSource
        : resolveEnvDefaultBookSource(),
    clock: options.clock,
    idGenerator: options.idGenerator,
  });

  const services: AppRuntimeServices = {
    ...baseServices,
    bookSource,
  };

  let initPromise: Promise<void> | null = null;

  return {
    platform,
    repository,
    secretStore,
    endpointConfigStore,
    bookSourceStore,
    offlineCoach,
    audioBridge,
    services,

    initialize(): Promise<void> {
      if (!initPromise) {
        initPromise = (async () => {
          await repository.initialize();
          if (platform !== 'web') await archiveAbandonedCalls(repository);
          await services.seed.ensureSeeded();
        })().catch((err) => {
          initPromise = null;
          throw err;
        });
      }
      return initPromise;
    },

    async dispose(): Promise<void> {
      initPromise = null;
      if (audioBridge) {
        await audioBridge.close();
      }
      if (repository.close) {
        await repository.close();
      }
    },
  };
}

let singletonRuntime: AppRuntime | null = null;

/** 获取跨平台全局单例 AppRuntime */
export function getAppRuntime(): AppRuntime {
  if (!singletonRuntime) {
    // The shipped app never starts a synthetic chat or switches to canned replies.
    singletonRuntime = createAppRuntime({ requireConnectedAI: true });
  }
  return singletonRuntime;
}

/** 供测试或热重载注入/重置单例运行时 */
export function setAppRuntimeForTests(runtime: AppRuntime | null): void {
  singletonRuntime = runtime;
}

export async function resetAppRuntimeForTests(): Promise<void> {
  if (singletonRuntime) {
    const old = singletonRuntime;
    singletonRuntime = null;
    await old.dispose();
  }
}
