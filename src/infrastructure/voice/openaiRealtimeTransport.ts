import {
  OPENAI_OFFICIAL_BASE_URL,
  OPENAI_REALTIME_MODEL,
  resolveOpenAIRealtimeVoiceId,
  type OpenAIRealtimeVoiceId,
} from '../../domain/types';
import {
  isOpenAIRealtimeDirectEndpoint,
  openAIRealtimeBrokerAccessCodeIssue,
  openAIRealtimeBrokerAddressIssue,
  openAIRealtimeDirectAddressIssue,
  openAIRealtimeDirectApiKeyIssue,
  openAIRealtimeModelIssue,
  resolveOpenAIRealtimeWsUrl,
} from '../../domain/serviceAddress';

const CLIENT_SECRET_PATH = '/v1/realtime/client-secret';
const REQUEST_TIMEOUT_MS = 12_000;
const SOCKET_OPEN = 1;

function isLegacyOpenAIRealtimeBetaModel(model: string): boolean {
  return /^gpt-4o-(?:mini-)?realtime/i.test(model.trim());
}

type ResponseStatus = 'completed' | 'cancelled' | 'failed' | 'incomplete';

export interface OpenAIRealtimeFunctionCall {
  itemId: string;
  callId: string;
  name: string;
  arguments: string;
}

export type OpenAIRealtimeEvent =
  | { type: 'audio'; itemId: string; contentIndex: number; responseId: string; delta: string }
  | { type: 'speechStarted'; itemId: string }
  | { type: 'transcript'; itemId: string; speaker: 'user'; text: string; final: boolean }
  | { type: 'transcript'; itemId: string; speaker: 'assistant'; responseId: string; contentIndex?: number; text: string; final: boolean }
  | { type: 'audioDone'; itemId: string; contentIndex: number; responseId: string }
  | { type: 'responseStarted'; responseId: string; requestId?: string }
  | { type: 'responseDone'; responseId: string; status: ResponseStatus; toolCalls?: OpenAIRealtimeFunctionCall[] }
  | { type: 'disconnect' }
  | { type: 'error'; message: string; fatal?: boolean };

export interface OpenAIRealtimeConnection {
  appendAudio(pcm24: string): void;
  clearInputAudio(): void;
  sendText(text: string): void;
  createResponse(requestId: string, instructions?: string): void;
  createNarrationResponse?(requestId: string, text: string): void;
  cancelResponse(responseId?: string): void;
  sendToolOutput(callId: string, output: string): void;
  deleteItem(itemId: string): void;
  truncateAudio(itemId: string, contentIndex: number, playedMs: number): void;
  close(): void;
}

export interface OpenAIRealtimeTool {
  type: 'function';
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface OpenAIRealtimeWebSocket {
  readonly readyState: number;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  send(data: string): void;
  close(): void;
}

type BrokerFetch = (
  url: string,
  init: {
    method: 'POST';
    headers: Record<string, string>;
    signal: AbortSignal;
    redirect: 'error';
  }
) => Promise<Pick<Response, 'ok' | 'status' | 'redirected' | 'json'>>;

export interface OpenAIRealtimeOptions {
  /** 自托管凭证服务模式（Broker）：HTTPS 根地址 */
  brokerUrl?: string;
  /** 自托管凭证服务模式（Broker）：服务端访问码 */
  accessCode?: string;
  /** 直连 / 自定义中转模式（BYOK）：显式启用直连 */
  direct?: boolean;
  /** 直连 / 自定义中转模式（BYOK）：OpenAI 或中转站 API Key */
  apiKey?: string;
  /** 直连 / 自定义中转模式（BYOK）：HTTPS Base URL（默认 https://api.openai.com/v1） */
  baseUrl?: string;
  /** 直连 / 自定义中转模式（BYOK）：可选自定义 wss:// 实时语音地址 */
  wsBaseUrl?: string;
  /** 实时语音模型 ID（默认 gpt-realtime-2.1-mini） */
  model?: string;
  signal: AbortSignal;
  probe?: boolean;
  narrationOnly?: boolean;
  voice?: OpenAIRealtimeVoiceId;
  instructions?: string;
  tools?: OpenAIRealtimeTool[];
  beforeSendSetup?: () => Promise<boolean> | boolean;
  onEvent?: (event: OpenAIRealtimeEvent) => void;
  /** On native, provide Expo fetch so redirect:'error' is enforced by the transport. */
  fetchImpl?: BrokerFetch;
  webSocketFactory?: (url: string, protocols: string[]) => OpenAIRealtimeWebSocket;
}

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function brokerEndpoint(input: string): string {
  const issue = openAIRealtimeBrokerAddressIssue(input);
  if (issue) throw new Error(issue);
  return `${new URL(input.trim()).origin}${CLIENT_SECRET_PATH}`;
}

function connectionCancelled(): Error {
  const error = new Error('已取消连接。');
  error.name = 'AbortError';
  return error;
}

async function mintClientSecret(options: OpenAIRealtimeOptions): Promise<string> {
  const endpoint = brokerEndpoint(options.brokerUrl ?? '');
  const accessCode = (options.accessCode ?? '').trim();
  const accessIssue = openAIRealtimeBrokerAccessCodeIssue(accessCode);
  if (accessIssue) throw new Error(accessIssue);
  if (!options.fetchImpl && globalThis.navigator?.product === 'ReactNative') {
    throw new Error('当前网络客户端无法安全检查凭证服务。');
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);
  options.signal.addEventListener('abort', abort, { once: true });

  try {
    if (options.signal.aborted) throw connectionCancelled();
    let response: Awaited<ReturnType<BrokerFetch>>;
    try {
      response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessCode}`, Accept: 'application/json' },
        signal: controller.signal,
        redirect: 'error',
      });
    } catch {
      if (options.signal.aborted) throw connectionCancelled();
      if (controller.signal.aborted) throw new Error('连接凭证服务超时，请重试。');
      throw new Error('无法连接凭证服务，请检查 HTTPS 地址和网络。');
    }
    if (options.signal.aborted) throw connectionCancelled();
    if (response.redirected || (response.status >= 300 && response.status < 400)) {
      throw new Error('凭证服务返回了重定向，请填写其 HTTPS 根地址。');
    }
    if (response.status === 401 || response.status === 403) {
      throw new Error('凭证服务拒绝访问，请检查访问码和服务端配置。');
    }
    if (response.status === 429) throw new Error('凭证服务已达到用量或请求限制，请稍后再试。');
    if (!response.ok) throw new Error('凭证服务暂时无法签发 OpenAI 会话凭证。');

    const data = record(await response.json().catch(() => null));
    if (options.signal.aborted) throw connectionCancelled();
    if (controller.signal.aborted) throw new Error('连接凭证服务超时，请重试。');
    if (
      typeof data?.value !== 'string' ||
      !/^ek_[A-Za-z0-9_-]{1,1024}$/.test(data.value) ||
      typeof data.expires_at !== 'number' ||
      !Number.isSafeInteger(data.expires_at) ||
      data.expires_at * 1000 <= Date.now()
    ) {
      throw new Error('凭证服务未返回有效的 OpenAI 短期凭证。');
    }
    return data.value;
  } finally {
    clearTimeout(timeout);
    options.signal.removeEventListener('abort', abort);
  }
}

function decodeSocketPayloadText(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) {
    try {
      return new TextDecoder('utf-8').decode(new Uint8Array(data));
    } catch {
      return null;
    }
  }
  if (ArrayBuffer.isView(data)) {
    try {
      return new TextDecoder('utf-8').decode(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      );
    } catch {
      return null;
    }
  }
  return null;
}

function message(data: unknown): Record<string, unknown> | null {
  const raw = decodeSocketPayloadText(data);
  if (!raw) return null;
  try {
    return record(JSON.parse(raw));
  } catch {
    return null;
  }
}

function formatOpenAIRealtimeError(errorRecord: Record<string, unknown> | null): string {
  const code = typeof errorRecord?.code === 'string' ? errorRecord.code.toLowerCase() : '';
  const type = typeof errorRecord?.type === 'string' ? errorRecord.type.toLowerCase() : '';
  const rawMsg = typeof errorRecord?.message === 'string' ? errorRecord.message.toLowerCase() : '';
  if (code === 'insufficient_quota' || code === 'rate_limit_exceeded') {
    return 'OpenAI 已达到用量或请求限制，请检查项目额度后重试。';
  }
  if (
    code === 'invalid_api_key' ||
    type === 'authentication_error' ||
    /invalid api key|incorrect api key|unauthorized|authentication/.test(rawMsg)
  ) {
    return 'OpenAI 密钥鉴权失败，请检查 API 密钥或中转站密钥是否正确。';
  }
  if (
    code === 'model_not_found' ||
    /model .* not found|does not exist|not have access to/.test(rawMsg)
  ) {
    return '当前账号或中转站不支持所选实时语音模型，请换一个模型后重试。';
  }
  if (code === 'session_expired') {
    return 'OpenAI 实时会话已过期，请重新发起通话。';
  }
  return 'OpenAI 实时会话返回错误，请检查网络、密钥与模型权限。';
}

function functionCalls(output: unknown): OpenAIRealtimeFunctionCall[] {
  if (!Array.isArray(output)) return [];
  return output.flatMap(value => {
    const item = record(value);
    if (item?.type !== 'function_call' || typeof item.id !== 'string' ||
        typeof item.call_id !== 'string' || typeof item.name !== 'string' ||
        typeof item.arguments !== 'string') return [];
    return [{ itemId: item.id, callId: item.call_id, name: item.name, arguments: item.arguments }];
  });
}

function toEvent(data: Record<string, unknown>): OpenAIRealtimeEvent | null {
  const { type, item_id: itemId, content_index: contentIndex, response_id: responseId, delta } = data;
  if (type === 'response.created') {
    const response = record(data.response);
    if (typeof response?.id !== 'string') return null;
    const requestId = record(response.metadata)?.qingyu_request;
    return {
      type: 'responseStarted', responseId: response.id,
      ...(typeof requestId === 'string' ? { requestId } : {}),
    };
  }
  if (type === 'response.done') {
    const response = record(data.response);
    const status = response?.status;
    if (typeof response?.id !== 'string') return null;
    if (status === 'completed' || status === 'cancelled' || status === 'failed' || status === 'incomplete') {
      const calls = functionCalls(response.output);
      return { type: 'responseDone', responseId: response.id, status, ...(calls.length ? { toolCalls: calls } : {}) };
    }
    return null;
  }
  if (typeof itemId !== 'string') return null;
  const validContentIndex = typeof contentIndex === 'number' && Number.isInteger(contentIndex) && contentIndex >= 0
    ? contentIndex
    : undefined;
  if (type === 'input_audio_buffer.speech_started') return { type: 'speechStarted', itemId };
  if (
    (type === 'response.output_audio.delta' || type === 'response.audio.delta') &&
    validContentIndex !== undefined &&
    typeof responseId === 'string' && typeof delta === 'string'
  ) {
    return { type: 'audio', itemId, contentIndex: validContentIndex, responseId, delta };
  }
  if (
    (type === 'response.output_audio.done' || type === 'response.audio.done') &&
    validContentIndex !== undefined &&
    typeof responseId === 'string'
  ) {
    return { type: 'audioDone', itemId, contentIndex: validContentIndex, responseId };
  }
  if (typeof delta === 'string') {
    if (type === 'conversation.item.input_audio_transcription.delta') {
      return { type: 'transcript', itemId, speaker: 'user', text: delta, final: false };
    }
    if (
      (type === 'response.output_audio_transcript.delta' || type === 'response.audio_transcript.delta') &&
      typeof responseId === 'string'
    ) {
      return {
        type: 'transcript', itemId, speaker: 'assistant', responseId, text: delta, final: false,
        ...(validContentIndex !== undefined ? { contentIndex: validContentIndex } : {}),
      };
    }
  }
  if (typeof data.transcript === 'string') {
    if (type === 'conversation.item.input_audio_transcription.completed') {
      return { type: 'transcript', itemId, speaker: 'user', text: data.transcript, final: true };
    }
    if (
      (type === 'response.output_audio_transcript.done' || type === 'response.audio_transcript.done') &&
      typeof responseId === 'string'
    ) {
      return {
        type: 'transcript', itemId, speaker: 'assistant', responseId, text: data.transcript, final: true,
        ...(validContentIndex !== undefined ? { contentIndex: validContentIndex } : {}),
      };
    }
  }
  return null;
}

export async function connectOpenAIRealtime(options: OpenAIRealtimeOptions): Promise<OpenAIRealtimeConnection> {
  if (options.signal.aborted) throw connectionCancelled();

  const model = options.model?.trim() || OPENAI_REALTIME_MODEL;
  const modelIssue = openAIRealtimeModelIssue(model);
  if (modelIssue) throw new Error(modelIssue);

  const isDirect =
    options.direct === true ||
    Boolean(options.apiKey?.trim()) ||
    Boolean(options.wsBaseUrl?.trim()) ||
    (Boolean(options.baseUrl?.trim()) &&
      isOpenAIRealtimeDirectEndpoint({
        baseUrl: options.baseUrl!,
        wsBaseUrl: options.wsBaseUrl,
      }));

  let secret: string;
  let realtimeUrl: string;
  if (isDirect) {
    const baseUrl = options.baseUrl?.trim() || OPENAI_OFFICIAL_BASE_URL;
    const addrIssue = openAIRealtimeDirectAddressIssue(baseUrl, options.wsBaseUrl);
    if (addrIssue) throw new Error(addrIssue);
    const rawKey = (options.apiKey ?? options.accessCode ?? '').trim();
    const keyIssue = openAIRealtimeDirectApiKeyIssue(rawKey);
    if (keyIssue) throw new Error(keyIssue);
    secret = rawKey;
    realtimeUrl = resolveOpenAIRealtimeWsUrl({
      baseUrl,
      wsBaseUrl: options.wsBaseUrl,
      model,
    });
  } else {
    secret = await mintClientSecret(options);
    if (options.signal.aborted) throw connectionCancelled();
    realtimeUrl = resolveOpenAIRealtimeWsUrl({
      baseUrl: OPENAI_OFFICIAL_BASE_URL,
      model,
    });
  }

  const isBetaProtocol = isLegacyOpenAIRealtimeBetaModel(model);
  let socket: OpenAIRealtimeWebSocket;
  const protocols = isBetaProtocol
    ? ['realtime', `openai-insecure-api-key.${secret}`, 'openai-beta.realtime-v1']
    : ['realtime', `openai-insecure-api-key.${secret}`];
  try {
    socket = options.webSocketFactory
      ? options.webSocketFactory(realtimeUrl, protocols)
      : new WebSocket(realtimeUrl, protocols) as unknown as OpenAIRealtimeWebSocket;
  } catch {
    throw new Error('无法创建 OpenAI 实时通话连接。');
  }

  return new Promise<OpenAIRealtimeConnection>((resolve, reject) => {
    let state: 'creating' | 'authorizing' | 'configuring' | 'ready' | 'closed' = 'creating';
    let sessionId: string;

    function end(error: Error | null, event?: OpenAIRealtimeEvent) {
      if (state === 'closed') return;
      const wasReady = state === 'ready';
      state = 'closed';
      clearTimeout(timeout);
      options.signal.removeEventListener('abort', onAbort);
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        // The underlying connection may have already closed.
      }
      if (!wasReady) reject(error ?? connectionCancelled());
      else if (event) options.onEvent?.(event);
    }

    function onAbort() {
      end(connectionCancelled());
    }

    function fail(text: string) {
      end(new Error(text), { type: 'error', message: text, fatal: true });
    }

    function send(data: Record<string, unknown>) {
      if (options.signal.aborted || state === 'closed') return;
      try {
        if (socket.readyState !== SOCKET_OPEN) throw new Error();
        socket.send(JSON.stringify(data));
      } catch {
        fail('实时通话发送失败，请重新连接。');
      }
    }

    const timeout = setTimeout(() => fail('等待 OpenAI 实时会话超时，请重试。'), REQUEST_TIMEOUT_MS);
    function sendLive(data: Record<string, unknown>) {
      if (state === 'ready' && !options.probe) send(data);
    }
    function sendCall(data: Record<string, unknown>) {
      if (!options.narrationOnly) sendLive(data);
    }
    const connection: OpenAIRealtimeConnection = {
      appendAudio(pcm24) {
        if (pcm24) sendCall({ type: 'input_audio_buffer.append', audio: pcm24 });
      },
      clearInputAudio() {
        sendCall({ type: 'input_audio_buffer.clear' });
      },
      sendText(text) {
        sendCall({
          type: 'conversation.item.create',
          item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] },
        });
      },
      createResponse(requestId, instructions) {
        sendCall({
          type: 'response.create',
          response: { metadata: { qingyu_request: requestId }, ...(instructions ? { instructions } : {}) },
        });
      },
      ...(options.narrationOnly ? {
        createNarrationResponse(requestId: string, text: string) {
          sendLive({
            type: 'response.create',
            response: {
              conversation: 'none',
              metadata: { qingyu_request: requestId },
              input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }],
              ...(isBetaProtocol
                ? { modalities: ['text', 'audio'] }
                : { output_modalities: ['audio'] }),
              tools: [],
              tool_choice: 'none',
            },
          });
        },
      } : {}),
      cancelResponse(responseId) {
        sendLive({ type: 'response.cancel', ...(responseId ? { response_id: responseId } : {}) });
      },
      sendToolOutput(callId, output) {
        sendCall({
          type: 'conversation.item.create',
          item: { type: 'function_call_output', call_id: callId, output },
        });
      },
      deleteItem(itemId) {
        sendCall({ type: 'conversation.item.delete', item_id: itemId });
      },
      truncateAudio(itemId, contentIndex, playedMs) {
        if (contentIndex === 0 && Number.isFinite(playedMs)) {
          sendCall({
            type: 'conversation.item.truncate', item_id: itemId,
            content_index: contentIndex, audio_end_ms: Math.max(0, Math.floor(playedMs)),
          });
        }
      },
      close: onAbort,
    };

    async function configure() {
      let allowed = true;
      try {
        if (!options.probe && options.beforeSendSetup) allowed = Boolean(await options.beforeSendSetup());
      } catch {
        allowed = false;
      }
      if (state !== 'authorizing') return;
      if (!allowed || options.signal.aborted) {
        onAbort();
        return;
      }
      state = 'configuring';
      const resolvedInstructions =
        (!options.probe && options.instructions?.trim()) ||
        '你是晴语的语音练习伙伴。根据对方使用的语言，以清楚、自然的发音回应。';
      const resolvedVoice = resolveOpenAIRealtimeVoiceId(options.voice);
      const sessionPayload: Record<string, unknown> = isBetaProtocol
        ? {
            modalities: ['text', 'audio'],
            instructions: resolvedInstructions,
            voice: resolvedVoice,
            input_audio_format: 'pcm16',
            output_audio_format: 'pcm16',
            input_audio_transcription:
              options.probe || options.narrationOnly ? null : { model: 'whisper-1' },
            turn_detection: options.narrationOnly
              ? null
              : { type: 'server_vad', create_response: true, interrupt_response: true },
            ...(options.narrationOnly
              ? { tools: [], tool_choice: 'none' }
              : !options.probe && options.tools
                ? { tools: options.tools }
                : {}),
          }
        : {
            type: 'realtime',
            output_modalities: ['audio'],
            instructions: resolvedInstructions,
            ...(options.narrationOnly
              ? { tools: [], tool_choice: 'none' }
              : !options.probe && options.tools
                ? { tools: options.tools }
                : {}),
            audio: {
              input: {
                format: { type: 'audio/pcm', rate: 24_000 },
                transcription:
                  options.probe || options.narrationOnly ? null : { model: 'gpt-transcribe' },
                turn_detection: options.narrationOnly
                  ? null
                  : { type: 'server_vad', create_response: true, interrupt_response: true },
              },
              output: { format: { type: 'audio/pcm', rate: 24_000 }, voice: resolvedVoice },
            },
          };
      send({
        type: 'session.update',
        session: sessionPayload,
      });
    }

    const handleParsedPayload = (parsed: Record<string, unknown>) => {
      if (state === 'closed' || options.signal.aborted) return;
      if (parsed.type === 'error') {
        const errRec = record(parsed.error);
        const code = errRec?.code;
        if (state === 'ready' && code === 'response_cancel_not_active') return;
        const text = formatOpenAIRealtimeError(errRec);
        if (state === 'ready') options.onEvent?.({ type: 'error', message: text });
        else fail(text);
        return;
      }

      const session = record(parsed.session);
      const isValidSessionType = (s: Record<string, unknown> | null) =>
        s?.type === 'realtime' || (isBetaProtocol && s?.type === undefined);
      if (parsed.type === 'session.created' && state === 'creating') {
        if (typeof session?.id !== 'string' || !isValidSessionType(session)) return;
        sessionId = session.id;
        state = 'authorizing';
        void configure();
        return;
      }
      if (parsed.type === 'session.updated' && state === 'configuring') {
        if (session?.id !== sessionId || !isValidSessionType(session)) return;
        state = 'ready';
        clearTimeout(timeout);
        resolve(connection);
        return;
      }
      if (state === 'ready' && !options.probe) {
        const event = toEvent(parsed);
        if (event) options.onEvent?.(event);
      }
    };

    socket.onmessage = ({ data }) => {
      if (state === 'closed' || options.signal.aborted) return;
      if (typeof Blob !== 'undefined' && data instanceof Blob) {
        void data
          .text()
          .then((txt) => {
            const parsed = message(txt);
            if (parsed) handleParsedPayload(parsed);
          })
          .catch(() => undefined);
        return;
      }
      const parsed = message(data);
      if (!parsed) return;
      handleParsedPayload(parsed);
    };
    socket.onerror = () => fail('OpenAI 实时连接失败，请检查网络和项目权限。');
    socket.onclose = () => end(new Error('OpenAI 实时会话已断开。'), { type: 'disconnect' });
    options.signal.addEventListener('abort', onAbort, { once: true });
    if (options.signal.aborted) onAbort();
  });
}

/** 跨平台 OpenAI Realtime 连通性探针（不开启麦克风，不发送任何学习内容），同时支持直连/中转与自建凭证服务模式。 */
export async function checkOpenAIRealtimeConnection(
  options: Omit<OpenAIRealtimeOptions, 'probe' | 'narrationOnly' | 'onEvent' | 'instructions' | 'tools'>
): Promise<void> {
  const connection = await connectOpenAIRealtime({
    ...options,
    probe: true,
  });
  connection.close();
}
