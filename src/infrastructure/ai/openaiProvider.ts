/**
 * 晴语（LumiTalk）v2.0 OpenAI 兼容文字 AI 适配器
 *
 * 统一兼容：
 * - DeepSeek (`https://api.deepseek.com/v1`)
 * - 通义千问 (`https://dashscope.aliyuncs.com/compatible-mode/v1`)
 * - 硅基流动 (`https://api.siliconflow.cn/v1`)
 * - 智谱清言 (`https://open.bigmodel.cn/api/paas/v4`)
 * - OpenAI (`https://api.openai.com/v1`)
 * - Google Gemini OpenAI 兼容层 (`https://generativelanguage.googleapis.com/v1beta/openai`)
 * - 本地 Ollama / 自定义代理 (`http://localhost:11434/v1`)
 *
 * 安全与容错边界：
 * - 30 秒默认超时 + 外部 AbortController 联动
 * - 401/403、429、超时、主动取消与网络错误精准中文归类
 * - 严禁在任何日志或错误文案中泄露 API Key
 * - testConnection 仅发送固定探测文本，绝不携带用户隐私数据
 */

import type { ZodType } from 'zod';
import type {
  LLMConnectionTestResult,
  LLMErrorCode,
  LLMErrorInfo,
  LLMGenerateOptions,
  LLMMessage,
  LLMProvider,
} from '../../ports/coach';
import { parseStructuredJson } from './structuredParser';

export const DEFAULT_LLM_TIMEOUT_MS = 30_000;
export const CONNECTION_PROBE_TEXT = '连接测试：请仅回复 OK';

export class LLMProviderError extends Error {
  readonly info: LLMErrorInfo;
  readonly aborted: boolean;
  readonly rawText?: string;

  constructor(
    info: LLMErrorInfo,
    options?: { aborted?: boolean; rawText?: string; cause?: unknown }
  ) {
    super(info.message);
    this.name = 'LLMProviderError';
    this.info = info;
    this.aborted = options?.aborted ?? false;
    this.rawText = options?.rawText;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export interface OpenAICompatibleProviderConfig {
  id: string;
  baseUrl: string;
  model: string;
  apiKey?: string | null;
  getApiKey?: () => Promise<string | null>;
  requiresApiKey?: boolean;
  defaultTimeoutMs?: number;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

/**
 * 将各服务商 Base URL 规范化为标准 `{baseUrl}/chat/completions`。
 * 若传入 Google Gemini 原生域名根路径，自动补齐 `/v1beta/openai/chat/completions`。
 */
export function resolveChatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new LLMProviderError({
      code: 'BAD_REQUEST',
      message: '未配置有效的 AI 接口 Base URL，请在设置页检查端点地址。',
      retryable: false,
    });
  }

  if (/\/chat\/completions$/i.test(trimmed)) {
    return trimmed;
  }

  if (/^https?:\/\/generativelanguage\.googleapis\.com$/i.test(trimmed)) {
    return `${trimmed}/v1beta/openai/chat/completions`;
  }
  if (/^https?:\/\/api\.openai\.com$/i.test(trimmed)) {
    return `${trimmed}/v1/chat/completions`;
  }

  return `${trimmed}/chat/completions`;
}

/**
 * 对错误文案/响应片段做敏感凭证脱敏：
 * 不仅匹配常见 `Bearer` / `sk-` / `AIza` 前缀，还强制替换本次实际传入的无前缀自定义 `apiKey`。
 */
export function redactApiKeyFromText(
  text: string,
  apiKey?: string | null
): string {
  let sanitized = text;
  const trimmedKey = apiKey?.trim() ?? '';
  if (trimmedKey.length > 0) {
    sanitized = sanitized.split(trimmedKey).join('[REDACTED]');
    const encodedKey = encodeURIComponent(trimmedKey);
    if (encodedKey !== trimmedKey && encodedKey.length >= 4) {
      sanitized = sanitized.split(encodedKey).join('[REDACTED]');
    }
  }
  return sanitized
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_\-]{6,}/gi, '[REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{10,}/g, '[REDACTED]');
}

function sanitizeErrorSnippet(text: string, apiKey?: string | null): string {
  return redactApiKeyFromText(text, apiKey).slice(0, 180).trim();
}

function mapHttpStatusError(
  status: number,
  bodyText: string,
  apiKey?: string | null
): LLMErrorInfo {
  const snippet = sanitizeErrorSnippet(bodyText, apiKey);

  if (status === 401 || status === 403) {
    return {
      code: 'UNAUTHORIZED',
      statusCode: status,
      message: `接口鉴权失败（HTTP ${status}），请检查 API Key 是否正确或模型访问权限是否开启。`,
      retryable: false,
    };
  }

  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      statusCode: 429,
      message:
        '请求过于频繁或额度不足（HTTP 429），请稍后重试或检查服务配额。',
      retryable: true,
    };
  }

  if (status === 400 || status === 404 || status === 422) {
    const detail = snippet ? `（${snippet}）` : '';
    return {
      code: 'BAD_REQUEST',
      statusCode: status,
      message: redactApiKeyFromText(
        `请求参数或模型名称不被端点接受（HTTP ${status}）${detail}，请检查模型 ID 与 Base URL。`,
        apiKey
      ),
      retryable: false,
    };
  }

  if (status >= 500) {
    return {
      code: 'NETWORK_ERROR',
      statusCode: status,
      message: `远端 AI 服务暂时不可用（HTTP ${status}），请稍后重试。`,
      retryable: true,
    };
  }

  return {
    code: 'UNKNOWN',
    statusCode: status,
    message: `AI 接口返回异常状态（HTTP ${status}），请稍后重试。`,
    retryable: status >= 500,
  };
}

function extractAssistantContent(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const choices = record.choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;

  const first = choices[0];
  if (!first || typeof first !== 'object') return null;
  const message = (first as Record<string, unknown>).message;
  if (!message || typeof message !== 'object') return null;

  const content = (message as Record<string, unknown>).content;
  if (typeof content === 'string') {
    return content;
  }

  if (Array.isArray(content)) {
    const joined = content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (
          part &&
          typeof part === 'object' &&
          typeof (part as Record<string, unknown>).text === 'string'
        ) {
          return (part as Record<string, unknown>).text as string;
        }
        return '';
      })
      .join('');
    return joined || null;
  }

  return null;
}

export class OpenAICompatibleProvider implements LLMProvider {
  readonly id: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly staticApiKey: string | null;
  private readonly getApiKeyFn?: () => Promise<string | null>;
  private readonly requiresApiKey: boolean;
  private readonly defaultTimeoutMs: number;
  private readonly extraHeaders: Record<string, string>;
  private readonly fetchImpl: typeof fetch;
  private lastResolvedApiKey: string | null = null;

  constructor(config: OpenAICompatibleProviderConfig) {
    this.id = config.id;
    this.baseUrl = config.baseUrl;
    this.model = config.model;
    this.staticApiKey = config.apiKey ?? null;
    this.getApiKeyFn = config.getApiKey;
    this.requiresApiKey = config.requiresApiKey ?? true;
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? DEFAULT_LLM_TIMEOUT_MS;
    this.extraHeaders = config.headers ?? {};
    this.fetchImpl = config.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  private createProviderError(
    info: LLMErrorInfo,
    apiKey: string | null,
    options?: { aborted?: boolean; rawText?: string; cause?: unknown }
  ): LLMProviderError {
    const safeInfo: LLMErrorInfo = {
      ...info,
      message: redactApiKeyFromText(info.message, apiKey),
    };
    const safeOptions = options
      ? {
          ...options,
          ...(options.rawText !== undefined
            ? { rawText: redactApiKeyFromText(options.rawText, apiKey) }
            : {}),
        }
      : undefined;
    return new LLMProviderError(safeInfo, safeOptions);
  }

  private async resolveApiKey(): Promise<string | null> {
    const key = this.getApiKeyFn
      ? await this.getApiKeyFn()
      : this.staticApiKey;
    const trimmed = key?.trim() ?? '';
    if (!trimmed && this.requiresApiKey) {
      throw new LLMProviderError({
        code: 'UNAUTHORIZED',
        message: '请在「设置与数据 → 文字」填写此服务的 API 密钥。',
        retryable: false,
      });
    }
    this.lastResolvedApiKey = trimmed || null;
    return this.lastResolvedApiKey;
  }

  async chat(
    messages: LLMMessage[],
    options?: LLMGenerateOptions
  ): Promise<string> {
    const endpointUrl = resolveChatCompletionsUrl(this.baseUrl);
    const apiKey = await this.resolveApiKey();

    if (apiKey) {
      try {
        const parsed = new URL(endpointUrl);
        const isLocal = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i.test(parsed.hostname);
        if (parsed.protocol === 'http:' && !isLocal) {
          throw this.createProviderError(
            {
              code: 'BAD_REQUEST',
              message: '带密钥的在线模型服务必须使用 HTTPS 地址，已拒绝通过明文 HTTP 发送凭证。',
              retryable: false,
            },
            apiKey
          );
        }
      } catch (err) {
        if (err instanceof LLMProviderError) throw err;
      }
    }

    if (options?.signal?.aborted) {
      throw new LLMProviderError(
        {
          code: 'UNKNOWN',
          message: '本次 AI 请求已主动取消。',
          retryable: false,
        },
        { aborted: true }
      );
    }

    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const controller = new AbortController();
    let timedOut = false;
    let externallyAborted = false;

    const onExternalAbort = () => {
      externallyAborted = true;
      controller.abort();
    };

    if (options?.signal) {
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...this.extraHeaders,
    };

    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const body: Record<string, unknown> = {
      model: this.model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
    };

    if (options?.temperature !== undefined) {
      body.temperature = options.temperature;
    }
    if (options?.maxTokens !== undefined) {
      body.max_tokens = options.maxTokens;
    }

    try {
      const response = await this.fetchImpl(endpointUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw this.createProviderError(
          mapHttpStatusError(response.status, errorText, apiKey),
          apiKey
        );
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch (err) {
        throw new LLMProviderError(
          {
            code: 'INVALID_RESPONSE',
            message: '模型响应体不是有效的 JSON 数据，无法读取回复内容。',
            retryable: true,
          },
          { cause: err }
        );
      }

      const content = extractAssistantContent(payload);
      if (content === null || content.trim().length === 0) {
        throw new LLMProviderError({
          code: 'INVALID_RESPONSE',
          message: '模型未返回有效文本内容，请重试或检查模型配置。',
          retryable: true,
        });
      }

      return content.trim();
    } catch (err) {
      if (err instanceof LLMProviderError) {
        if (apiKey && err.info.message.includes(apiKey)) {
          throw this.createProviderError(err.info, apiKey, {
            aborted: err.aborted,
            rawText: err.rawText,
          });
        }
        throw err;
      }

      if (externallyAborted || options?.signal?.aborted) {
        throw new LLMProviderError(
          {
            code: 'UNKNOWN',
            message: '本次 AI 请求已主动取消。',
            retryable: false,
          },
          { aborted: true, cause: err }
        );
      }

      if (timedOut) {
        const seconds = Math.max(1, Math.round(timeoutMs / 1000));
        throw new LLMProviderError(
          {
            code: 'TIMEOUT',
            message: `AI 请求超时（超过 ${seconds} 秒未响应），请检查网络后重试。`,
            retryable: true,
          },
          { cause: err }
        );
      }

      const isAbortName =
        err instanceof Error &&
        (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
      if (isAbortName) {
        throw new LLMProviderError(
          {
            code: 'UNKNOWN',
            message: '本次 AI 请求已主动取消。',
            retryable: false,
          },
          { aborted: true, cause: err }
        );
      }

      throw new LLMProviderError(
        {
          code: 'NETWORK_ERROR',
          message: '网络连接失败，无法访问 AI 接口，请检查网络状态或自定义 Base URL。',
          retryable: true,
        },
        { cause: err }
      );
    } finally {
      clearTimeout(timer);
      if (options?.signal) {
        options.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  async generateStructured<T>(
    messages: LLMMessage[],
    schema: ZodType<T>,
    options?: LLMGenerateOptions
  ): Promise<T> {
    const rawText = await this.chat(messages, options);
    const parsed = parseStructuredJson(rawText, schema);
    if (!parsed.ok) {
      throw this.createProviderError(
        {
          code: 'INVALID_RESPONSE',
          message: `模型结构化输出校验失败：${parsed.reason}`,
          retryable: true,
        },
        this.lastResolvedApiKey,
        { rawText: parsed.rawText }
      );
    }
    return parsed.data;
  }

  async testConnection(options?: {
    timeoutMs?: number;
    signal?: AbortSignal;
  }): Promise<LLMConnectionTestResult> {
    const startedAt = Date.now();
    try {
      await this.chat(
        [{ role: 'user', content: CONNECTION_PROBE_TEXT }],
        {
          temperature: 0,
          maxTokens: 16,
          timeoutMs: options?.timeoutMs ?? Math.min(this.defaultTimeoutMs, 15_000),
          signal: options?.signal,
        }
      );

      return {
        ok: true,
        latencyMs: Math.max(0, Date.now() - startedAt),
        message: '连接成功，模型响应正常。',
      };
    } catch (err) {
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (err instanceof LLMProviderError) {
        return {
          ok: false,
          latencyMs,
          message: err.info.message,
          errorCode: err.info.code,
        };
      }

      const fallbackCode: LLMErrorCode = 'UNKNOWN';
      return {
        ok: false,
        latencyMs,
        message: '连接测试发生未知异常，请检查网络和配置后重试。',
        errorCode: fallbackCode,
      };
    }
  }
}
