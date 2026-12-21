/**
 * 晴语（LumiTalk）Gemini Live 官方音色目录与原生实时音色试听
 *
 * 1. 拉取 Google 官方预置音色目录：`GET /v1beta/voices?type=prebuilt`（支持 Gemini 4 Live 2000+ 最新音色）
 *    - 始终通过 `x-goog-api-key` 请求头传密钥，绝不拼入 URL；
 *    - 显式绑定 `globalThis` 调用 `fetch`，避免浏览器 `Illegal invocation`。
 * 2. 原生 Live 音色试听：`requestLiveVoicePreview`
 *    - 直接连接当前配置的实时语音模型（如 `gemini-4-live`），发出一句简短中文示范，
 *      收集 24kHz PCM16 音频后立即挂断并返回给播放器试听，确保听到的就是实际通话音质。
 */

import { GEMINI_LIVE_VOICE_NAMES } from '../../domain/types';
import { GOOGLE_LIVE_HOST, liveDestination } from '../../domain/serviceAddress';
import type { EndpointConfigStore, SecretStore } from '../../ports/secretStore';
import { redactApiKeyFromText } from '../ai/openaiProvider';
import {
  DEFAULT_GEMINI_LIVE_HOST,
  DEFAULT_GEMINI_LIVE_MODEL,
  GeminiLiveVoiceProvider,
  isGeminiProviderId,
  isValidWebSocketUrl,
} from './geminiLiveVoiceProvider';
import {
  concatPcm16Base64Chunks,
  MAX_PCM_CONCAT_BYTES,
  WebPcm24Player,
} from './webAudioBridge';
import { playNarration } from '../../platform/clipPlayer';

const DEFAULT_VOICES_TIMEOUT_MS = 15_000;
const LIVE_PREVIEW_TIMEOUT_MS = 20_000;
const MAX_VOICE_PAGES = 5;
const MAX_RETURNED_VOICES = 2500;
const MAX_PREVIEW_CACHE_ENTRIES = 32;

const previewAudioCache = new Map<string, string>();
let voiceEndpointCacheEpoch = 0;

export function getVoiceEndpointCacheEpoch(): number {
  return voiceEndpointCacheEpoch;
}

export function bumpVoiceEndpointCacheEpoch(): void {
  voiceEndpointCacheEpoch += 1;
  previewAudioCache.clear();
}

export function clearLiveVoicePreviewCache() {
  previewAudioCache.clear();
}

function canUseStreamingWebAudio(): boolean {
  const g = globalThis as Record<string, unknown>;
  return (
    typeof document !== 'undefined' &&
    (typeof g.AudioContext === 'function' ||
      typeof g.webkitAudioContext === 'function')
  );
}

const CLASSIC_VOICE_SET = new Set<string>(GEMINI_LIVE_VOICE_NAMES);

export type GeminiVoiceGender = 'female' | 'male' | 'neutral' | 'unknown';

export interface GeminiPrebuiltVoiceItem {
  /** 传给 prebuiltVoiceConfig.voiceName 的唯一 ID */
  id: string;
  /** 展示名称 */
  displayName: string;
  /** 性别分类 */
  gender: GeminiVoiceGender;
  /** 支持的 BCP-47 语言列表（为空代表多语/通用） */
  languageCodes: string[];
  /** 简短描述 */
  description?: string;
  /** 风格/标签 */
  tags: string[];
  /** 是否属于早期 5 个经典音色 */
  isClassic: boolean;
  /** 是否显式标注中文支持（zh / cmn） */
  isExplicitChinese: boolean;
  /** 是否适合中文通话（显式中文或通用多语） */
  isChineseFriendly: boolean;
}

export interface FetchGeminiVoicesResult {
  ok: boolean;
  voices: GeminiPrebuiltVoiceItem[];
  latencyMs: number;
  message: string;
  errorCode?:
    | 'UNCONFIGURED'
    | 'BAD_REQUEST'
    | 'UNAUTHORIZED'
    | 'NOT_FOUND'
    | 'RATE_LIMITED'
    | 'TIMEOUT'
    | 'ABORTED'
    | 'NETWORK_ERROR'
    | 'SERVER_ERROR'
    | 'INVALID_RESPONSE';
}

export interface VoiceRuntimeAccess {
  endpointConfigStore: Pick<EndpointConfigStore, 'getActiveVoiceEndpoint'>;
  secretStore: Pick<SecretStore, 'getApiKey'>;
}

export function resolveGoogleVoicesUrl(
  baseUrl: string,
  pageToken?: string
): string {
  const cleaned = baseUrl.trim().replace(/\/+$/, '');
  let target: string;
  if (/\/voices$/i.test(cleaned)) {
    target = cleaned;
  } else if (/\/v1(?:beta|alpha)?$/i.test(cleaned)) {
    target = `${cleaned}/voices`;
  } else {
    target = `${cleaned}/v1beta/voices`;
  }
  const params = new URLSearchParams({
    type: 'prebuilt',
    pageSize: '1000',
  });
  if (pageToken?.trim()) {
    params.set('pageToken', pageToken.trim());
  }
  return `${target}?${params.toString()}`;
}

function normalizeVoiceId(raw: string): string {
  return raw.trim().replace(/^voices\//i, '');
}

function normalizeGender(raw: unknown): GeminiVoiceGender {
  if (typeof raw !== 'string') return 'unknown';
  const clean = raw.trim().toLowerCase();
  if (clean === 'female' || clean === 'f' || clean === 'woman' || clean === 'ssml_voice_gender_female') {
    return 'female';
  }
  if (clean === 'male' || clean === 'm' || clean === 'man' || clean === 'ssml_voice_gender_male') {
    return 'male';
  }
  if (clean === 'neutral' || clean === 'non_binary' || clean === 'non-binary' || clean === 'ssml_voice_gender_neutral') {
    return 'neutral';
  }
  return 'unknown';
}

function extractStringList(value: unknown): string[] {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim());
  }
  return [];
}

function parseVoicesPayload(
  payload: unknown
): { voices: GeminiPrebuiltVoiceItem[]; nextPageToken: string | null } | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const rawList = Array.isArray(record.voices)
    ? record.voices
    : Array.isArray(record.data)
      ? record.data
      : null;
  if (!rawList) return null;

  const voices: GeminiPrebuiltVoiceItem[] = [];
  for (const rawItem of rawList) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;

    const voiceType = typeof item.type === 'string' ? item.type.trim().toLowerCase() : '';
    if (voiceType && voiceType !== 'prebuilt' && voiceType !== 'system' && voiceType !== 'preset') {
      continue;
    }

    const rawId =
      typeof item.id === 'string' && item.id.trim()
        ? item.id
        : typeof item.voiceId === 'string' && item.voiceId.trim()
          ? item.voiceId
          : typeof item.voice_id === 'string' && item.voice_id.trim()
            ? item.voice_id
            : typeof item.voiceName === 'string' && item.voiceName.trim()
              ? item.voiceName
              : typeof item.voice_name === 'string' && item.voice_name.trim()
                ? item.voice_name
                : typeof item.name === 'string' && item.name.trim()
                  ? item.name
                  : '';
    const id = normalizeVoiceId(rawId);
    if (!id) continue;

    const displayName =
      typeof item.displayName === 'string' && item.displayName.trim()
        ? item.displayName.trim()
        : typeof item.display_name === 'string' && item.display_name.trim()
          ? item.display_name.trim()
          : id;

    const languageCodes = Array.from(
      new Set([
        ...extractStringList(item.languageCodes),
        ...extractStringList(item.language_codes),
        ...extractStringList(item.languages),
        ...extractStringList(item.languageCode),
        ...extractStringList(item.language_code),
        ...extractStringList(item.language),
        ...extractStringList(item.locale),
      ])
    );

    const gender = normalizeGender(item.gender ?? item.ssmlGender ?? item.ssml_gender);

    const description =
      typeof item.description === 'string' && item.description.trim()
        ? item.description.trim()
        : typeof item.summary === 'string' && item.summary.trim()
          ? item.summary.trim()
          : undefined;

    const tags = Array.from(
      new Set([
        ...extractStringList(item.tags),
        ...extractStringList(item.styles),
        ...extractStringList(item.style),
        ...extractStringList(item.accent),
        ...extractStringList(item.age),
        ...extractStringList(item.characteristics),
      ])
    ).slice(0, 6);

    const isClassic = CLASSIC_VOICE_SET.has(id);
    const isExplicitChinese = languageCodes.some((code) =>
      /^(?:zh|cmn|yue)(?:[-_]|$)|chinese|mandarin/i.test(code)
    );
    const isMultilingual =
      languageCodes.length === 0 ||
      languageCodes.some((code) => /^(?:multi|mul|auto|all|any)$/i.test(code));
    const isChineseFriendly = isExplicitChinese || isMultilingual;

    voices.push({
      id,
      displayName,
      gender,
      languageCodes,
      description,
      tags,
      isClassic,
      isExplicitChinese,
      isChineseFriendly,
    });
  }

  const nextPageToken =
    typeof record.nextPageToken === 'string' && record.nextPageToken.trim()
      ? record.nextPageToken.trim()
      : typeof record.next_page_token === 'string' && record.next_page_token.trim()
        ? record.next_page_token.trim()
        : null;

  return { voices, nextPageToken };
}

function dedupeAndSortVoices(items: GeminiPrebuiltVoiceItem[]): GeminiPrebuiltVoiceItem[] {
  const byId = new Map<string, GeminiPrebuiltVoiceItem>();
  for (const item of items) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  const unique = Array.from(byId.values());

  const rank = (item: GeminiPrebuiltVoiceItem): number => {
    if (!item.isClassic && item.isExplicitChinese) return 0;
    if (!item.isClassic && item.isChineseFriendly) return 1;
    if (item.isClassic) return 2;
    return 3;
  };

  unique.sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return a.displayName.localeCompare(b.displayName, 'en', { numeric: true });
  });

  return unique.slice(0, MAX_RETURNED_VOICES);
}

async function fetchTextWithTimeout(params: {
  url: string;
  headers: Record<string, string>;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl: typeof fetch;
}): Promise<{ status: number; ok: boolean; text: string }> {
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      controller.abort();
    } else {
      params.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, params.timeoutMs);

  try {
    const doFetch = params.fetchImpl;
    const response = await doFetch.call(globalThis, params.url, {
      method: 'GET',
      headers: params.headers,
      signal: controller.signal,
    });
    const text = await response.text();
    return { status: response.status, ok: response.ok, text };
  } catch (err) {
    if (timedOut) {
      const timeoutErr = new Error('VOICES_TIMEOUT');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    if (params.signal?.aborted) {
      const abortErr = new Error('VOICES_ABORTED');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (params.signal) {
      params.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function fetchGeminiPrebuiltVoicesWithKey(input: {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<FetchGeminiVoicesResult> {
  const startedAt = Date.now();
  const baseUrl = input.baseUrl.trim();
  const apiKey = input.apiKey.trim();
  const timeoutMs = input.timeoutMs ?? DEFAULT_VOICES_TIMEOUT_MS;
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;

  const fail = (
    errorCode: FetchGeminiVoicesResult['errorCode'],
    message: string
  ): FetchGeminiVoicesResult => ({
    ok: false,
    voices: [],
    latencyMs: Math.max(0, Date.now() - startedAt),
    message,
    errorCode,
  });

  if (!baseUrl || !baseUrl.startsWith('https://')) {
    return fail('BAD_REQUEST', '请使用 HTTPS 语音服务地址后再拉取官方音色库。');
  }
  if (!apiKey) {
    return fail('UNAUTHORIZED', '请先配置 Google 语音 API 密钥。');
  }
  if (typeof fetchImpl !== 'function') {
    return fail('NETWORK_ERROR', '当前环境不支持网络请求。');
  }

  try {
    const collected: GeminiPrebuiltVoiceItem[] = [];
    let nextPageToken: string | undefined;

    for (let page = 0; page < MAX_VOICE_PAGES; page += 1) {
      const url = resolveGoogleVoicesUrl(baseUrl, nextPageToken);
      const res = await fetchTextWithTimeout({
        url,
        headers: {
          Accept: 'application/json',
          'x-goog-api-key': apiKey,
        },
        timeoutMs,
        signal: input.signal,
        fetchImpl,
      });

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          return fail('UNAUTHORIZED', '鉴权失败，请检查密钥是否具备访问音色目录的权限。');
        }
        if (res.status === 404) {
          return fail(
            'NOT_FOUND',
            '当前服务地址暂未开放 /v1beta/voices 官方音色目录接口（404）。'
          );
        }
        if (res.status === 429) {
          return fail('RATE_LIMITED', '请求过于频繁或额度不足（429），请稍后重试。');
        }
        if (res.status >= 500) {
          return fail('SERVER_ERROR', `音色目录服务暂时不可用（HTTP ${res.status}）。`);
        }
        const safeSnippet = redactApiKeyFromText(res.text, apiKey).slice(0, 120).trim();
        return fail(
          'BAD_REQUEST',
          safeSnippet
            ? `获取音色目录失败（HTTP ${res.status}）：${safeSnippet}`
            : `获取音色目录失败（HTTP ${res.status}）。`
        );
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(res.text);
      } catch {
        return fail('INVALID_RESPONSE', '音色目录返回数据格式异常，请稍后重试。');
      }

      const pageData = parseVoicesPayload(parsed);
      if (!pageData) {
        return fail('INVALID_RESPONSE', '音色目录响应缺少 voices 字段。');
      }

      collected.push(...pageData.voices);
      if (!pageData.nextPageToken || collected.length >= MAX_RETURNED_VOICES) {
        break;
      }
      nextPageToken = pageData.nextPageToken;
    }

    const voices = dedupeAndSortVoices(collected);
    return {
      ok: true,
      voices,
      latencyMs: Math.max(0, Date.now() - startedAt),
      message:
        voices.length > 0
          ? `已获取 ${voices.length} 个官方预置音色`
          : '音色目录返回为空',
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      return fail('TIMEOUT', '获取官方音色目录超时，请检查网络连接后重试。');
    }
    if (err instanceof Error && err.name === 'AbortError') {
      return fail('ABORTED', '已取消获取音色目录。');
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactApiKeyFromText(rawMsg, apiKey).slice(0, 120);
    return fail(
      'NETWORK_ERROR',
      safeMsg ? `无法连接音色目录接口：${safeMsg}` : '无法连接音色目录接口，请检查网络。'
    );
  }
}

export async function fetchGeminiPrebuiltVoices(
  access: VoiceRuntimeAccess,
  options?: {
    signal?: AbortSignal;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<FetchGeminiVoicesResult> {
  const voiceEndpoint = await access.endpointConfigStore.getActiveVoiceEndpoint();
  if (!voiceEndpoint) {
    return {
      ok: false,
      voices: [],
      latencyMs: 0,
      errorCode: 'UNCONFIGURED',
      message: '请先在设置中连接 Google 实时语音服务。',
    };
  }
  const dest = liveDestination(voiceEndpoint.baseUrl, voiceEndpoint.wsBaseUrl);
  if (dest.issue) {
    return {
      ok: false,
      voices: [],
      latencyMs: 0,
      errorCode: 'BAD_REQUEST',
      message: dest.issue,
    };
  }
  const apiKey = (await access.secretStore.getApiKey(voiceEndpoint.id))?.trim() ?? '';
  if (!apiKey) {
    return {
      ok: false,
      voices: [],
      latencyMs: 0,
      errorCode: 'UNAUTHORIZED',
      message: '未找到已保存的语音 API 密钥，请先连接 Google 语音。',
    };
  }

  return fetchGeminiPrebuiltVoicesWithKey({
    baseUrl: voiceEndpoint.baseUrl || `https://${GOOGLE_LIVE_HOST}`,
    apiKey,
    signal: options?.signal,
    timeoutMs: options?.timeoutMs,
    fetchImpl: options?.fetchImpl,
  });
}

/**
 * 直接使用当前配置的 Gemini Live 实时语音模型（如 `gemini-4-live`）试听指定音色，
 * 返回 24kHz 单声道 PCM16 Base64 音频供本地即时播放。
 */
export async function requestLiveVoicePreview(
  access: VoiceRuntimeAccess,
  input: {
    voiceName: string;
    text: string;
    signal: AbortSignal;
    timeoutMs?: number;
    onConnected?: () => void;
    onAudioChunk?: (pcm24Base64: string) => void;
    providerFactory?: (options: ConstructorParameters<typeof GeminiLiveVoiceProvider>[0]) => GeminiLiveVoiceProvider;
  }
): Promise<string> {
  const voiceName = input.voiceName.trim();
  const cleanText = input.text.trim();
  if (!voiceName) {
    throw new Error('请选择要试听的音色。');
  }
  if (!cleanText) {
    throw new Error('试听文本不能为空。');
  }
  if (input.signal.aborted) {
    throw new Error('已取消试听。');
  }

  const voiceEndpoint = await access.endpointConfigStore.getActiveVoiceEndpoint();
  if (!voiceEndpoint) {
    throw new Error('请先连接 Google 语音服务后再试听。');
  }
  const dest = liveDestination(voiceEndpoint.baseUrl, voiceEndpoint.wsBaseUrl);
  if (dest.issue) {
    throw new Error(dest.issue);
  }
  const apiKey = (await access.secretStore.getApiKey(voiceEndpoint.id))?.trim() ?? '';
  if (!apiKey) {
    throw new Error('未找到语音 API 密钥，请重新连接 Google 语音。');
  }

  const hasValidWs = isValidWebSocketUrl(voiceEndpoint.wsBaseUrl);
  const rawModel = voiceEndpoint.model?.trim() ?? '';
  const effectiveModel = isGeminiProviderId(voiceEndpoint.providerId)
    ? rawModel || DEFAULT_GEMINI_LIVE_MODEL
    : rawModel || DEFAULT_GEMINI_LIVE_MODEL;

  const providerOptions: ConstructorParameters<typeof GeminiLiveVoiceProvider>[0] = {
    apiKey,
    providerId: voiceEndpoint.providerId,
    wsBaseUrl: hasValidWs ? voiceEndpoint.wsBaseUrl : undefined,
    host: hasValidWs ? undefined : DEFAULT_GEMINI_LIVE_HOST,
    model: effectiveModel,
    voiceName,
    awaitSetupComplete: true,
    minimalPreviewMode: true,
    connectTimeoutMs: 12_000,
  };

  const provider = input.providerFactory
    ? input.providerFactory(providerOptions)
    : new GeminiLiveVoiceProvider(providerOptions);

  const chunks: string[] = [];
  let approxBytes = 0;

  let resolveTurn: (() => void) | null = null;
  let rejectTurn: ((err: Error) => void) | null = null;
  let settled = false;

  const donePromise = new Promise<void>((resolve, reject) => {
    resolveTurn = resolve;
    rejectTurn = reject;
  });
  // 防止在 await provider.connect() 阶段提前取消/报错时触发未捕获的 Promise rejection
  donePromise.catch(() => {});

  const finishOk = () => {
    if (settled) return;
    settled = true;
    resolveTurn?.();
  };

  const finishErr = (err: Error) => {
    if (settled) return;
    settled = true;
    rejectTurn?.(err);
  };

  const createAbortError = () => {
    const err = new Error('已取消试听。');
    err.name = 'AbortError';
    return err;
  };

  const onAbort = () => finishErr(createAbortError());
  input.signal.addEventListener('abort', onAbort, { once: true });

  const timeoutMs = input.timeoutMs ?? LIVE_PREVIEW_TIMEOUT_MS;
  const timer = setTimeout(() => {
    if (chunks.length > 0) {
      finishOk();
    } else {
      finishErr(new Error('实时语音试听超时，请检查网络或当前模型配额后重试。'));
    }
  }, timeoutMs);

  let handle: Awaited<ReturnType<GeminiLiveVoiceProvider['connect']>> | null = null;
  try {
    handle = await provider.connect({
      signal: input.signal,
      systemInstruction:
        '只用自然真人的中文聊天口吻原样读出用户句子，不加任何开场白或额外内容。',
      tools: [],
      onAudioOut: (chunkBase64) => {
        if (!chunkBase64 || settled) return;
        const estBytes = Math.floor((chunkBase64.length * 3) / 4);
        if (approxBytes + estBytes <= MAX_PCM_CONCAT_BYTES) {
          chunks.push(chunkBase64);
          approxBytes += estBytes;
        }
        input.onAudioChunk?.(chunkBase64);
      },
      onTranscript: () => {},
      onToolCall: () => {},
      onTurnComplete: () => {
        finishOk();
      },
      onError: (err) => {
        const safeMsg = redactApiKeyFromText(err.message || '', apiKey);
        if (chunks.length > 0 && /关闭|断开|closed/i.test(safeMsg)) {
          finishOk();
          return;
        }
        finishErr(
          new Error(
            safeMsg || '当前音色暂无法在所选模型中试听，请尝试其他音色。'
          )
        );
      },
    });

    if (input.signal.aborted) {
      throw createAbortError();
    }

    if (!handle.sendTextTurn) {
      throw new Error('当前实时语音连接暂不支持示范句试听。');
    }
    input.onConnected?.();
    handle.sendTextTurn(`读出这句：「${cleanText}」`);
    await donePromise;
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', onAbort);
    if (handle) {
      try {
        await handle.close();
      } catch {
        // ignore close cleanup errors
      }
    }
  }

  if (chunks.length === 0) {
    throw new Error('未收到该音色的音频输出，请检查模型权限或换一个音色试试。');
  }

  return concatPcm16Base64Chunks(chunks, MAX_PCM_CONCAT_BYTES);
}

/**
 * 极速试听入口：
 * 1. 命中本会话缓存时 0ms 瞬时播放（零额外 API 费用）；
 * 2. Web 端边收流边用 WebPcm24Player 实时开播（收到首包即出声，不等整句生成结束）；
 * 3. 原生端收完后通过 playNarration 播放并写入缓存。
 */
export async function playLiveVoicePreview(
  access: VoiceRuntimeAccess,
  input: {
    voiceName: string;
    text: string;
    modelKey?: string;
    signal: AbortSignal;
    onStage?: (stage: 'connecting' | 'generating' | 'playing') => void;
    providerFactory?: (options: ConstructorParameters<typeof GeminiLiveVoiceProvider>[0]) => GeminiLiveVoiceProvider;
  }
): Promise<void> {
  const voiceName = input.voiceName.trim();
  const cleanText = input.text.trim();
  const cacheKey = `${voiceEndpointCacheEpoch}::${input.modelKey?.trim() || 'live'}::${voiceName}::${cleanText}`;

  const cached = previewAudioCache.get(cacheKey);
  if (cached) {
    input.onStage?.('playing');
    await playNarration(cached, 1.0, input.signal);
    return;
  }

  input.onStage?.('connecting');

  if (canUseStreamingWebAudio()) {
    const player = new WebPcm24Player();
    player.prime();
    let startedPlaying = false;
    const onAbort = () => {
      player.interrupt();
    };
    input.signal.addEventListener('abort', onAbort, { once: true });

    try {
      const fullPcm = await requestLiveVoicePreview(access, {
        voiceName,
        text: cleanText,
        signal: input.signal,
        providerFactory: input.providerFactory,
        onConnected: () => {
          if (!input.signal.aborted && !startedPlaying) {
            input.onStage?.('generating');
          }
        },
        onAudioChunk: (chunk) => {
          if (input.signal.aborted) return;
          if (!startedPlaying) {
            startedPlaying = true;
            input.onStage?.('playing');
          }
          player.enqueue(chunk);
        },
      });

      if (!input.signal.aborted) {
        if (previewAudioCache.size >= MAX_PREVIEW_CACHE_ENTRIES) {
          const oldest = previewAudioCache.keys().next().value;
          if (oldest !== undefined) previewAudioCache.delete(oldest);
        }
        previewAudioCache.set(cacheKey, fullPcm);

        // 等待已排队的尾部 PCM 播完（支持随时取消）
        await new Promise<void>((resolve) => {
          if (input.signal.aborted || player.queuedSourceCount === 0) {
            resolve();
            return;
          }
          const stopWait = () => {
            clearInterval(poll);
            resolve();
          };
          input.signal.addEventListener('abort', stopWait, { once: true });
          const poll = setInterval(() => {
            if (input.signal.aborted || player.queuedSourceCount === 0) {
              input.signal.removeEventListener('abort', stopWait);
              clearInterval(poll);
              resolve();
            }
          }, 80);
        });
      }
    } finally {
      input.signal.removeEventListener('abort', onAbort);
      await player.close();
    }
    return;
  }

  const fullPcm = await requestLiveVoicePreview(access, {
    voiceName,
    text: cleanText,
    signal: input.signal,
    providerFactory: input.providerFactory,
    onConnected: () => {
      if (!input.signal.aborted) input.onStage?.('generating');
    },
  });
  if (input.signal.aborted) return;
  if (previewAudioCache.size >= MAX_PREVIEW_CACHE_ENTRIES) {
    const oldest = previewAudioCache.keys().next().value;
    if (oldest !== undefined) previewAudioCache.delete(oldest);
  }
  previewAudioCache.set(cacheKey, fullPcm);
  input.onStage?.('playing');
  await playNarration(fullPcm, 1.0, input.signal);
}
