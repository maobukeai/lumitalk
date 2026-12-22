import {
  OPENAI_OFFICIAL_REALTIME_WS_URL,
  OPENAI_REALTIME_MODEL,
  type EndpointConfig,
} from './types';

export function isGoogleVoiceEndpoint(endpoint: EndpointConfig | null): endpoint is EndpointConfig {
  if (!endpoint || endpoint.providerId !== 'gemini-live') return false;
  if (endpoint.baseUrl.trim().replace(/\/+$/, '') !== 'https://' + GOOGLE_LIVE_HOST) return false;
  return !endpoint.wsBaseUrl ||
    endpoint.wsBaseUrl === 'wss://' + GOOGLE_LIVE_HOST + '/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
}

export function assertBookCredentialTransport(url: URL) {
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('带访问凭证的书源需要 HTTPS。请检查目录地址。');
  }
}

/** Service addresses are stored in ordinary preferences. Pass credentials separately. */
export function serviceAddressIssue(
  value: string,
  kind: 'text' | 'voice' | 'socket',
  hasKey = true
): string | null {
  const address = value.trim();
  if (/[：／＼。？＃＠]/.test(address)) return '网址包含全角符号，请使用英文冒号、斜杠和句点。';
  if (!address || /[\s\\]/.test(address)) return '请填写完整的服务地址，去掉空格。';
  if (!/^(?:https?|wss):\/\/[^/]/.test(address)) return '请填写完整的服务地址。';
  let url: URL;
  try { url = new URL(address); }
  catch { return '无法识别服务地址，请检查协议、域名和端口。'; }
  if (!url.hostname) return '请填写服务的域名。';
  if (url.username || url.password || /[?#]/.test(address)) {
    return '地址中不能包含账号、密码或查询参数。请在密钥栏单独填写凭证。';
  }
  if (kind === 'socket') {
    return url.protocol === 'wss:' ? null : '实时语音地址需要以 wss:// 开头。';
  }
  if (url.protocol === 'https:') return null;
  if (kind === 'text' && url.protocol === 'http:' && !hasKey &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname)) return null;
  return '请使用 HTTPS 服务地址。免密本机模型可以使用 http://localhost。';
}

export const GOOGLE_LIVE_HOST = 'generativelanguage.googleapis.com';
export const OPENAI_API_HOST = 'api.openai.com';

function extractRawUrlHostname(address: string): string | null {
  const m = /^(?:https|wss):\/\/(\[[\dA-Fa-f:.]+\]|[A-Za-z0-9.-]+)(?::(\d{1,5}))?(?:\/.*)?$/i.exec(
    address.trim()
  );
  if (!m?.[1]) return null;
  if (m[2] && Number(m[2]) > 65535) return null;
  return m[1].toLowerCase();
}

export function isOfficialOpenAIHost(baseUrl: string): boolean {
  const rawHost = extractRawUrlHostname(baseUrl);
  if (!rawHost) return false;
  if (serviceAddressIssue(baseUrl, 'voice')) return false;
  return rawHost === OPENAI_API_HOST;
}

/**
 * 判断 OpenAI Realtime 端点是否走「自带 API Key / 自定义中转直连」模式：
 * - 官方地址 `https://api.openai.com`（或其 `/v1`）
 * - 或显式填写了 `wss://` 实时语音地址的第三方 OpenAI Realtime 中转站
 * 其余（仅填自建 HTTPS 根地址、未填 `wss://`）一律视为「自托管凭证服务（Broker）」模式。
 */
export function isOpenAIRealtimeDirectEndpoint(
  endpoint: Pick<EndpointConfig, 'baseUrl' | 'wsBaseUrl'>
): boolean {
  if (endpoint.wsBaseUrl?.trim()) return true;
  return isOfficialOpenAIHost(endpoint.baseUrl);
}

export function openAIRealtimeModelIssue(model: string): string | null {
  const clean = model.trim();
  if (!clean || !/^[A-Za-z0-9._:/-]{2,160}$/.test(clean)) {
    return '请填写有效的 OpenAI 实时语音模型名称（仅限英文字母、数字与 . _ - : /）。';
  }
  return null;
}

export function openAIRealtimeDirectAddressIssue(
  baseUrl: string,
  wsBaseUrl?: string
): string | null {
  const address = baseUrl.trim();
  const baseIssue = serviceAddressIssue(address, 'voice');
  if (baseIssue) return baseIssue;
  if (!extractRawUrlHostname(address)) {
    return '请输入有效的 HTTPS 服务地址（例如 https://api.openai.com/v1）。';
  }
  const cleanWs = wsBaseUrl?.trim() ?? '';
  if (cleanWs) {
    const wsIssue = serviceAddressIssue(cleanWs, 'socket');
    if (wsIssue) return wsIssue;
    if (!extractRawUrlHostname(cleanWs)) {
      return '请输入有效的 wss:// 实时语音地址（例如 wss://api.openai.com/v1/realtime）。';
    }
    return null;
  }
  if (!isOfficialOpenAIHost(address)) {
    return '使用自定义 OpenAI 中转站时，请填写 wss:// 实时语音地址（例如 wss://relay.example.com/v1/realtime）。';
  }
  return null;
}

export function openAIRealtimeDirectApiKeyIssue(apiKey: string): string | null {
  const clean = apiKey.trim();
  if (clean.length < 8 || clean.length > 1024 || /[\s\u0000-\u001f]/.test(clean)) {
    return '请粘贴完整的 OpenAI API 密钥或中转站密钥，并检查是否包含空格。';
  }
  return null;
}

export function resolveOpenAIRealtimeWsUrl(
  endpoint: Pick<EndpointConfig, 'baseUrl' | 'wsBaseUrl' | 'model'>
): string {
  const wsBase = (endpoint.wsBaseUrl?.trim() || OPENAI_OFFICIAL_REALTIME_WS_URL).replace(/\/+$/, '');
  const model = endpoint.model?.trim() || OPENAI_REALTIME_MODEL;
  return `${wsBase}?model=${encodeURIComponent(model)}`;
}

export function openAIRealtimeBrokerAddressIssue(baseUrl: string): string | null {
  const address = baseUrl.trim();
  const issue = '请输入自托管凭证服务的 HTTPS 根地址（例如 https://voice.example.com）。';
  // The native URL implementation does not normalize percent-encoded hostnames.
  const origin = /^https:\/\/(\[[\dA-Fa-f:.]+\]|[A-Za-z0-9.-]+)(?::(\d{1,5}))?\/?$/.exec(address);
  if (!origin?.[1] || (origin[2] && Number(origin[2]) > 65535) || serviceAddressIssue(address, 'voice')) return issue;
  if (/(?:^|\.)openai\.com\.?$/i.test(origin[1])) return issue;
  return null;
}

export function openAIRealtimeBrokerAccessCodeIssue(accessCode: string): string | null {
  const code = accessCode.trim();
  return /^(?:sk-|ek[_-])/i.test(code) || !/^[A-Za-z0-9._~+\/-]{1,1024}={0,2}$/.test(code)
    ? '请输入凭证服务签发方提供的访问码。'
    : null;
}

export function openAIRealtimeEndpointIssue(
  endpoint: Pick<EndpointConfig, 'baseUrl' | 'wsBaseUrl' | 'model' | 'requiresApiKey' | 'isActive'>
): string | null {
  if (!endpoint.requiresApiKey) return 'OpenAI Realtime 需要填写密钥或凭证服务访问码。';
  if (endpoint.isActive) return '请在实时语音设置中绑定 OpenAI Realtime。';
  const modelIssue = openAIRealtimeModelIssue(endpoint.model);
  if (modelIssue) return modelIssue;
  if (isOpenAIRealtimeDirectEndpoint(endpoint)) {
    return openAIRealtimeDirectAddressIssue(endpoint.baseUrl, endpoint.wsBaseUrl);
  }
  const addressIssue = openAIRealtimeBrokerAddressIssue(endpoint.baseUrl);
  if (addressIssue) return addressIssue;
  if (endpoint.model !== OPENAI_REALTIME_MODEL) return `OpenAI Realtime 凭证服务使用 ${OPENAI_REALTIME_MODEL}。`;
  return null;
}

/** A blank socket can mean Google only when the entered base is Google. */
export function liveDestination(baseUrl: string, wsBaseUrl?: string): { host: string; issue: string | null } {
  const socket = wsBaseUrl?.trim() || '';
  const issue = serviceAddressIssue(baseUrl, 'voice') ?? (socket ? serviceAddressIssue(socket, 'socket') : null);
  if (issue) return { host: '', issue };
  const base = new URL(baseUrl.trim());
  const host = socket ? new URL(socket).host : GOOGLE_LIVE_HOST;
  if (base.host !== GOOGLE_LIVE_HOST && host === GOOGLE_LIVE_HOST) {
    return { host: '', issue: '自定义服务需要自己的 wss:// 实时语音地址。请向服务商确认后填写。' };
  }
  return { host, issue: null };
}

const SENSITIVE_URL_QUERY_PARAMS = new Set<string>([
  'token',
  'access_token',
  'refresh_token',
  'auth',
  'auth_token',
  'bearer',
  'sig',
  'signature',
  'key',
  'api_key',
  'apikey',
  'secret',
  'client_secret',
  'private_key',
  'password',
  'credential',
  'x-amz-signature',
  'x-amz-credential',
  'x-amz-security-token',
  'x-goog-signature',
  'x-goog-credential',
  'access-token',
  'api-key',
  'authorization',
]);

/**
 * 检测 URL 是否携带用户凭据（username:password@）或敏感鉴权查询参数（如 token / sig / X-Amz-Signature）。
 * 合法的 data:image/... URI 或不含敏感参数的公开 http(s) URL 返回 false。
 */
export function hasSensitiveCredentialsInUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) return false;
  if (/^data:/i.test(trimmed)) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.username.length > 0 || parsed.password.length > 0) {
    return true;
  }

  for (const rawKey of parsed.searchParams.keys()) {
    const normalizedKey = rawKey.trim().toLowerCase();
    if (SENSITIVE_URL_QUERY_PARAMS.has(normalizedKey)) {
      return true;
    }
  }

  return false;
}
