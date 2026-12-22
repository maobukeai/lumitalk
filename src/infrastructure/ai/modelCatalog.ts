/**
 * 晴语（LumiTalk）可用模型目录拉取器
 *
 * 统一支持：
 * - Google Gemini 原生模型目录（`GET /v1beta/models?pageSize=200`，使用 `x-goog-api-key` 请求头，绝不将密钥拼入 URL）
 * - OpenAI 兼容模型目录（`GET {baseUrl}/models`，使用 `Authorization: Bearer` 请求头）
 * - 自定义 Gemini 中转兼容回退（非 Google 官方域名在 `/v1beta/models` 返回 404/405 时自动尝试 `/models`）
 */

import { GOOGLE_LIVE_HOST, serviceAddressIssue } from '../../domain/serviceAddress';
import { redactApiKeyFromText } from './openaiProvider';

export const DEFAULT_MODEL_CATALOG_TIMEOUT_MS = 15_000;
const MAX_GOOGLE_MODEL_PAGES = 3;
const MAX_RETURNED_MODELS = 400;

export type ModelCatalogChannel = 'voice' | 'text';
export type ModelCatalogSource = 'google_native' | 'openai_compatible';

export interface AvailableModelItem {
  /** 归一化后的模型 ID（已去掉 Google 前缀 `models/`） */
  id: string;
  /** 人类可读名称（如 Google 返回的 displayName） */
  displayName?: string;
  /** 简短描述 */
  description?: string;
  /** 所属厂商或组织 */
  ownedBy?: string;
  /** 原始支持的方法列表（Google API 返回） */
  supportedGenerationMethods: string[];
  /** 是否支持实时双向语音（bidiGenerateContent / live / native-audio） */
  supportsLive: boolean;
  /** 是否支持常规文字对话（generateContent 且非纯 TTS/Embedding） */
  supportsChat: boolean;
  /** 是否为语音朗读/TTS 专用模型 */
  supportsTts: boolean;
  /** 在当前通道（voice / text）下是否推荐 */
  recommended: boolean;
}

export interface FetchAvailableModelsInput {
  channel: ModelCatalogChannel;
  providerId?: string;
  baseUrl: string;
  apiKey?: string | null;
  requiresApiKey?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface FetchAvailableModelsResult {
  ok: boolean;
  models: AvailableModelItem[];
  source: ModelCatalogSource | null;
  latencyMs: number;
  message: string;
  errorCode?:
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

function stripTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function isGoogleNativeModelsEndpoint(
  baseUrl: string,
  providerId?: string
): boolean {
  const cleaned = stripTrailingSlashes(baseUrl);
  if (!cleaned) return false;
  if (/\/openai(?:\/|$)/i.test(cleaned)) {
    return false;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.hostname.toLowerCase() === GOOGLE_LIVE_HOST) {
      return true;
    }
  } catch {
    return false;
  }
  const normalizedProvider = providerId?.trim().toLowerCase() ?? '';
  return (
    normalizedProvider === 'gemini-live' ||
    normalizedProvider === 'gemini' ||
    normalizedProvider.startsWith('google-gemini')
  );
}

export function resolveGoogleModelsUrl(
  baseUrl: string,
  pageToken?: string
): string {
  const cleaned = stripTrailingSlashes(baseUrl);
  let target: string;
  if (/\/models$/i.test(cleaned)) {
    target = cleaned;
  } else if (/\/v1(?:beta|alpha)?$/i.test(cleaned)) {
    target = `${cleaned}/models`;
  } else {
    target = `${cleaned}/v1beta/models`;
  }
  const params = new URLSearchParams({ pageSize: '200' });
  if (pageToken?.trim()) {
    params.set('pageToken', pageToken.trim());
  }
  return `${target}?${params.toString()}`;
}

export function resolveOpenAIModelsUrl(baseUrl: string): string {
  const cleaned = stripTrailingSlashes(baseUrl).replace(
    /\/chat\/completions$/i,
    ''
  );
  if (/\/models$/i.test(cleaned)) {
    return cleaned;
  }
  if (/^https?:\/\/generativelanguage\.googleapis\.com$/i.test(cleaned)) {
    return `${cleaned}/v1beta/openai/models`;
  }
  if (/^https?:\/\/api\.openai\.com$/i.test(cleaned)) {
    return `${cleaned}/v1/models`;
  }
  return `${cleaned}/models`;
}

function normalizeModelId(rawId: string): string {
  return rawId.trim().replace(/^models\//i, '');
}

function isNonChatUtilityModel(id: string): boolean {
  return /(?:^|[-_/])(embed|embedding|text-embedding|imagen|veo|aqa|whisper|dall-e|moderation|rerank|bge)(?:[-_/\d]|$)/i.test(
    id
  );
}

function inferModelCapabilities(params: {
  id: string;
  methods: string[];
  channel: ModelCatalogChannel;
  hasMethodMetadata: boolean;
}): Pick<
  AvailableModelItem,
  'supportsLive' | 'supportsChat' | 'supportsTts' | 'recommended'
> {
  const { id, methods, channel, hasMethodMetadata } = params;
  const methodSet = new Set(methods.map((m) => m.trim().toLowerCase()));
  const supportsTts = /(?:^|[-_/])tts(?:[-_/]|$)/i.test(id);
  const isNonConversationalRealtime =
    /realtime-(?:whisper|translate|transcribe)/i.test(id);
  const supportsLive =
    methodSet.has('bidigeneratecontent') ||
    (!isNonConversationalRealtime &&
      /(?:-live(?:[-_]|$)|^gemini-live-|native-audio|realtime)/i.test(id));
  const utilityOnly = isNonChatUtilityModel(id);

  let supportsChat: boolean;
  if (hasMethodMetadata) {
    supportsChat =
      methodSet.has('generatecontent') && !supportsTts && !utilityOnly;
  } else {
    supportsChat = !supportsTts && !utilityOnly;
  }

  const recommended =
    channel === 'voice'
      ? supportsLive
      : supportsChat && !supportsLive;

  return {
    supportsLive,
    supportsChat,
    supportsTts,
    recommended,
  };
}

function parseGoogleModelsPayload(
  payload: unknown,
  channel: ModelCatalogChannel
): { models: AvailableModelItem[]; nextPageToken: string | null } | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.models)) return null;

  const models: AvailableModelItem[] = [];
  for (const rawItem of record.models) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const rawName =
      typeof item.name === 'string'
        ? item.name
        : typeof item.id === 'string'
          ? item.id
          : '';
    const id = normalizeModelId(rawName);
    if (!id) continue;

    const methods = Array.isArray(item.supportedGenerationMethods)
      ? item.supportedGenerationMethods.filter(
          (m): m is string => typeof m === 'string' && m.trim().length > 0
        )
      : [];
    const caps = inferModelCapabilities({
      id,
      methods,
      channel,
      hasMethodMetadata: methods.length > 0,
    });
    const displayName =
      typeof item.displayName === 'string' && item.displayName.trim()
        ? item.displayName.trim()
        : undefined;
    const description =
      typeof item.description === 'string' && item.description.trim()
        ? item.description.trim()
        : undefined;

    models.push({
      id,
      displayName,
      description,
      ownedBy: 'Google',
      supportedGenerationMethods: methods,
      ...caps,
    });
  }

  const nextPageToken =
    typeof record.nextPageToken === 'string' && record.nextPageToken.trim()
      ? record.nextPageToken.trim()
      : null;

  return { models, nextPageToken };
}

function parseOpenAIModelsPayload(
  payload: unknown,
  channel: ModelCatalogChannel
): AvailableModelItem[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const rawList = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : null;
  if (!rawList) return null;

  const models: AvailableModelItem[] = [];
  for (const rawItem of rawList) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Record<string, unknown>;
    const rawId =
      typeof item.id === 'string'
        ? item.id
        : typeof item.name === 'string'
          ? item.name
          : typeof item.model === 'string'
            ? item.model
            : '';
    const id = normalizeModelId(rawId);
    if (!id) continue;

    const methods = Array.isArray(item.supportedGenerationMethods)
      ? item.supportedGenerationMethods.filter(
          (m): m is string => typeof m === 'string' && m.trim().length > 0
        )
      : [];
    const caps = inferModelCapabilities({
      id,
      methods,
      channel,
      hasMethodMetadata: methods.length > 0,
    });

    const displayName =
      typeof item.displayName === 'string' && item.displayName.trim()
        ? item.displayName.trim()
        : undefined;
    const description =
      typeof item.description === 'string' && item.description.trim()
        ? item.description.trim()
        : undefined;
    const ownedBy =
      typeof item.owned_by === 'string' && item.owned_by.trim()
        ? item.owned_by.trim()
        : undefined;

    models.push({
      id,
      displayName,
      description,
      ownedBy,
      supportedGenerationMethods: methods,
      ...caps,
    });
  }

  return models;
}

function dedupeAndSortModels(
  items: AvailableModelItem[],
  channel: ModelCatalogChannel
): AvailableModelItem[] {
  const byId = new Map<string, AvailableModelItem>();
  for (const item of items) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  const unique = Array.from(byId.values());

  const rank = (item: AvailableModelItem): number => {
    if (channel === 'voice') {
      if (item.supportsLive) return 0;
      if (item.supportsChat) return 1;
      if (item.supportsTts) return 2;
      return 3;
    }
    if (item.recommended) return 0;
    if (item.supportsChat) return 1;
    if (item.supportsLive) return 2;
    return 3;
  };

  unique.sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id, 'en', { numeric: true });
  });

  return unique.slice(0, MAX_RETURNED_MODELS);
}

function mapHttpError(
  status: number,
  bodyText: string,
  apiKey?: string | null
): Pick<FetchAvailableModelsResult, 'errorCode' | 'message'> {
  const safeSnippet = redactApiKeyFromText(bodyText, apiKey).slice(0, 120).trim();
  if (status === 401 || status === 403) {
    return {
      errorCode: 'UNAUTHORIZED',
      message: '鉴权失败，请检查 API 密钥是否正确且具备查看模型列表的权限。',
    };
  }
  if (status === 404) {
    return {
      errorCode: 'NOT_FOUND',
      message: '当前服务地址不支持自动拉取模型列表（404），请手动填写模型名称。',
    };
  }
  if (status === 429) {
    return {
      errorCode: 'RATE_LIMITED',
      message: '请求过于频繁或额度不足（429），请稍后再试。',
    };
  }
  if (status >= 500) {
    return {
      errorCode: 'SERVER_ERROR',
      message: `服务端暂时不可用（HTTP ${status}），请稍后重试。`,
    };
  }
  return {
    errorCode: 'BAD_REQUEST',
    message: safeSnippet
      ? `获取模型列表失败（HTTP ${status}）：${safeSnippet}`
      : `获取模型列表失败（HTTP ${status}）。`,
  };
}

async function fetchJsonWithTimeout(params: {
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
      const timeoutErr = new Error('MODEL_CATALOG_TIMEOUT');
      timeoutErr.name = 'TimeoutError';
      throw timeoutErr;
    }
    if (params.signal?.aborted) {
      const abortErr = new Error('MODEL_CATALOG_ABORTED');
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

export async function fetchAvailableModels(
  input: FetchAvailableModelsInput
): Promise<FetchAvailableModelsResult> {
  const startedAt = Date.now();
  const baseUrl = input.baseUrl.trim();
  const apiKey = input.apiKey?.trim() || null;
  const requiresApiKey = input.requiresApiKey ?? true;
  const timeoutMs = input.timeoutMs ?? DEFAULT_MODEL_CATALOG_TIMEOUT_MS;
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;

  const fail = (
    errorCode: FetchAvailableModelsResult['errorCode'],
    message: string
  ): FetchAvailableModelsResult => ({
    ok: false,
    models: [],
    source: null,
    latencyMs: Math.max(0, Date.now() - startedAt),
    message,
    errorCode,
  });

  const addressIssue = serviceAddressIssue(
    baseUrl,
    input.channel === 'voice' ? 'voice' : 'text',
    requiresApiKey || Boolean(apiKey)
  );
  if (addressIssue) {
    return fail('BAD_REQUEST', addressIssue);
  }
  if (requiresApiKey && !apiKey) {
    return fail('UNAUTHORIZED', '请先填写 API 密钥后再获取可用模型。');
  }
  if (apiKey && !baseUrl.startsWith('https://')) {
    return fail('BAD_REQUEST', '请通过 HTTPS 地址使用 API 密钥获取模型列表。');
  }
  if (typeof fetchImpl !== 'function') {
    return fail('NETWORK_ERROR', '当前运行环境不支持网络请求。');
  }

  const useGoogleNative = isGoogleNativeModelsEndpoint(baseUrl, input.providerId);
  const isOfficialGoogleHost = (() => {
    try {
      return new URL(baseUrl).hostname.toLowerCase() === GOOGLE_LIVE_HOST;
    } catch {
      return false;
    }
  })();

  const requestOpenAICompatible = async (): Promise<FetchAvailableModelsResult> => {
    const url = resolveOpenAIModelsUrl(baseUrl);
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }
    const res = await fetchJsonWithTimeout({
      url,
      headers,
      timeoutMs,
      signal: input.signal,
      fetchImpl,
    });
    if (!res.ok) {
      const mapped = mapHttpError(res.status, res.text, apiKey);
      return fail(mapped.errorCode, mapped.message);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.text);
    } catch {
      return fail(
        'INVALID_RESPONSE',
        '服务端返回的模型列表格式无法解析，请手动填写模型名称。'
      );
    }
    const models = parseOpenAIModelsPayload(parsed, input.channel);
    if (!models) {
      return fail(
        'INVALID_RESPONSE',
        '服务端未返回标准模型列表字段（data/models），请手动填写模型名称。'
      );
    }
    const sorted = dedupeAndSortModels(models, input.channel);
    return {
      ok: true,
      models: sorted,
      source: 'openai_compatible',
      latencyMs: Math.max(0, Date.now() - startedAt),
      message:
        sorted.length > 0
          ? `已获取 ${sorted.length} 个可用模型`
          : '服务返回了空的模型列表',
    };
  };

  try {
    if (useGoogleNative) {
      const collected: AvailableModelItem[] = [];
      let nextPageToken: string | undefined;

      for (let page = 0; page < MAX_GOOGLE_MODEL_PAGES; page += 1) {
        const url = resolveGoogleModelsUrl(baseUrl, nextPageToken);
        const headers: Record<string, string> = {
          Accept: 'application/json',
        };
        if (apiKey) {
          headers['x-goog-api-key'] = apiKey;
        }
        const res = await fetchJsonWithTimeout({
          url,
          headers,
          timeoutMs,
          signal: input.signal,
          fetchImpl,
        });

        if (!res.ok) {
          // 自定义中转站可能仅暴露 OpenAI 兼容 `/models`，首请求 404/405 时自动尝试回退
          if (
            page === 0 &&
            !isOfficialGoogleHost &&
            (res.status === 404 || res.status === 405 || res.status === 501)
          ) {
            return await requestOpenAICompatible();
          }
          const mapped = mapHttpError(res.status, res.text, apiKey);
          return fail(mapped.errorCode, mapped.message);
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(res.text);
        } catch {
          return fail(
            'INVALID_RESPONSE',
            'Google 模型目录响应格式异常，请稍后重试。'
          );
        }

        const googleParsed = parseGoogleModelsPayload(parsed, input.channel);
        if (!googleParsed) {
          // 某些中转站即使在 /v1beta/models 也可能返回 OpenAI `{ data: [...] }` 格式
          const fallbackOpenAI = parseOpenAIModelsPayload(parsed, input.channel);
          if (fallbackOpenAI) {
            const sorted = dedupeAndSortModels(fallbackOpenAI, input.channel);
            return {
              ok: true,
              models: sorted,
              source: 'openai_compatible',
              latencyMs: Math.max(0, Date.now() - startedAt),
              message:
                sorted.length > 0
                  ? `已获取 ${sorted.length} 个可用模型`
                  : '服务返回了空的模型列表',
            };
          }
          return fail(
            'INVALID_RESPONSE',
            '模型目录响应缺少 models 字段，请手动填写模型名称。'
          );
        }

        collected.push(...googleParsed.models);
        if (
          !googleParsed.nextPageToken ||
          collected.length >= MAX_RETURNED_MODELS
        ) {
          break;
        }
        nextPageToken = googleParsed.nextPageToken;
      }

      const sorted = dedupeAndSortModels(collected, input.channel);
      return {
        ok: true,
        models: sorted,
        source: 'google_native',
        latencyMs: Math.max(0, Date.now() - startedAt),
        message:
          sorted.length > 0
            ? `已获取 ${sorted.length} 个可用模型`
            : '当前账号暂未返回可用模型',
      };
    }

    return await requestOpenAICompatible();
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') {
      return fail('TIMEOUT', '获取模型列表超时，请检查网络连接后重试。');
    }
    if (err instanceof Error && err.name === 'AbortError') {
      return fail('ABORTED', '已取消获取模型列表。');
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactApiKeyFromText(rawMsg, apiKey).slice(0, 120);
    return fail(
      'NETWORK_ERROR',
      safeMsg ? `无法连接模型列表接口：${safeMsg}` : '无法连接模型列表接口，请检查网络。'
    );
  }
}
