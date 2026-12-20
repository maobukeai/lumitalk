import type { EndpointConfig } from './types';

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
