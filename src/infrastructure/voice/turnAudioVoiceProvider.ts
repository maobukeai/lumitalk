/**
 * 晴语（LumiTalk）v2.0 语音通道 2：TurnAudio 分段音频适配引擎（Expo Go 调试期适配）
 *
 * 严格对齐设计规格说明书 v2.0 第 6.1 节：
 * - 将单轮录制的音频片段（16kHz PCM 或 WAV/M4A Base64）通过标准 HTTPS 请求
 *   发送至 Google Gemini `generateContent` 接口（内联音频 + 对话上下文）
 * - 支持 `search_knowledge_base` / `update_mastery` 本地工具调用与 `sendToolResponse` 闭环
 * - 通过 TTS 适配器（支持注入，默认平滑桥接 Web Speech / expo-speech）朗读回复并触发转写回调
 */

import { GOOGLE_CHAT_MODEL } from '../../content/googleModels';
import { serviceAddressIssue } from '../../domain/serviceAddress';
import type { VoiceAudioMimeType } from '../../domain/types';
import {
  speakCleanChunkedText,
  stopCleanSpeech,
} from '../../platform/ttsEngine';
import type {
  VoiceConnectConfig,
  VoiceError,
  VoiceProvider,
  VoiceSessionHandle,
  VoiceToolCall,
  VoiceToolName,
} from '../../ports/voiceProvider';
import {
  DEFAULT_GEMINI_LIVE_HOST,
  DEFAULT_GEMINI_VOICE_TOOLS,
  isGeminiProviderId,
  normalizeGeminiTools,
  redactSecretFromText,
  VoiceEndpointMismatchError,
} from './geminiLiveVoiceProvider';
import { detectAudioMimeFromBytes } from './nativeAudioBridge';
import {
  base64ToBytes,
  bytesToBase64,
  createWavFromPcm16Base64,
} from './webAudioBridge';

export const DEFAULT_TURN_AUDIO_BASE_URL = 'https://generativelanguage.googleapis.com';
export const DEFAULT_TURN_AUDIO_MODEL = GOOGLE_CHAT_MODEL;
const DEFAULT_TURN_TIMEOUT_MS = 30_000;

export interface TurnAudioTtsAdapter {
  speak(text: string): void | Promise<void>;
  stop(): void | Promise<void>;
}

export interface TurnAudioSessionConfig extends VoiceConnectConfig {
  /** 工具响应凑齐后、即将发起第 2 次续发 HTTP 请求前的实时撤权/隐私复核钩子；返回 false 时取消续发 */
  beforeFollowUpRequest?: () => Promise<boolean> | boolean;
}

export interface TurnAudioSessionHandle extends VoiceSessionHandle {
  /** 仅清空对话历史与未提交缓冲，保留当前 systemInstruction（用于撤权/瞬时摘录净化） */
  clearHistory: () => void;
}

declare module '../../ports/voiceProvider' {
  interface VoiceConnectConfig {
    /** 工具响应凑齐后、即将发起第 2 次续发 HTTP 请求前的实时撤权/隐私复核钩子；返回 false 时取消续发 */
    beforeFollowUpRequest?: () => Promise<boolean> | boolean;
  }

  interface VoiceSessionHandle {
    /** 仅清空对话历史与未提交缓冲，保留当前 systemInstruction（用于撤权/瞬时摘录净化） */
    clearHistory?: () => void;
  }
}

const TRANSIENT_GROUNDING_BLOCK_REGEX =
  /\s*(?:\[|【)\s*(?:本轮知识库参考依据|本轮参考原文|本轮检索参考依据|本轮检索原文)[\s\S]*$/;

/**
 * 剥离随单轮请求附带的瞬时参考原文/知识库参考依据区块，仅保留纯净用户发言，
 * 避免 TurnAudio 持久对话历史在后续轮次重传敏感或跨书瞬时摘录。
 */
export function stripTransientGroundingBlockForHistory(text: string): string {
  if (!text) return '';
  return text.replace(TRANSIENT_GROUNDING_BLOCK_REGEX, '').trim();
}

export interface TurnAudioVoiceProviderOptions {
  apiKey?: string | null;
  getApiKey?: () => Promise<string | null>;
  /** 端点供应商标识，用于防止非 Gemini 密钥发往 Google */
  providerId?: string;
  baseUrl?: string;
  model?: string;
  /** 传入 sendAudioChunk 的默认音频格式，默认按 16kHz PCM 自动封装 WAV */
  inputMimeType?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  tts?: TurnAudioTtsAdapter;
}

interface GeminiContentPart {
  text?: string;
  inline_data?: {
    mime_type: string;
    data: string;
  };
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiContentTurn {
  role: 'user' | 'model';
  parts: GeminiContentPart[];
}

function isSupportedToolName(name: unknown): name is VoiceToolName {
  return name === 'search_knowledge_base' || name === 'update_mastery';
}

function buildGenerateContentUrl(
  baseUrl: string,
  model: string
): string {
  const cleanedBase = baseUrl.trim().replace(/\/+$/, '');
  const cleanModel = model.trim().replace(/^models\//, '');
  return cleanedBase.includes('/v1beta')
    ? `${cleanedBase}/models/${encodeURIComponent(cleanModel)}:generateContent`
    : `${cleanedBase}/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
}

function mapHttpErrorToVoiceError(status: number): VoiceError {
  if (status === 401 || status === 403) {
    return {
      code: 'UNAUTHORIZED',
      message:
        '分段音频接口鉴权失败（401/403），请检查 Google AI Studio API Key 或中转配置。',
    };
  }
  if (status === 429) {
    return {
      code: 'RATE_LIMITED',
      message:
        '分段音频请求触发限流或免费配额已达上限（429），请稍后再试或切回安静文字/设备语音模式。',
    };
  }
  return {
    code: 'NETWORK_ERROR',
    message: `分段音频接口请求失败（HTTP ${status}），请稍后重试或切换文字模式。`,
  };
}

function mergeBase64Chunks(chunks: readonly string[]): string {
  if (chunks.length === 0) return '';
  if (chunks.length === 1) return chunks[0]!;

  const decoded = chunks.map((chunk) => base64ToBytes(chunk));
  const totalLen = decoded.reduce((sum, arr) => sum + arr.byteLength, 0);
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const part of decoded) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return bytesToBase64(merged);
}

const PLACEHOLDER_USER_TRANSCRIPT_REGEX =
  /^(?:[（(\[【]\s*(?:语音发言|未识别语音|未检测到转写|音频|语音输入|无)\s*[）)\]】]|语音发言|无|none|n\/a|\.+|…+)$/i;

function isPlaceholderTurnTranscript(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_USER_TRANSCRIPT_REGEX.test(trimmed)) return true;
  // 至少包含 2 个有效中文或字母数字字符（过滤单标点如 "。" 与单字噪音）
  const effectiveChars = trimmed.match(/[\u4e00-\u9fffA-Za-z0-9]/g);
  if ((effectiveChars?.length ?? 0) < 2) return true;
  return false;
}

function normalizeTurnAudioMimeType(
  rawMime: string
): VoiceAudioMimeType {
  const base = rawMime.split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'audio/m4a' || base === 'audio/x-m4a' || base === 'audio/mp4') {
    return 'audio/mp4';
  }
  if (base === 'audio/aac' || base === 'audio/x-aac') {
    return 'audio/aac';
  }
  if (base === 'audio/wav' || base === 'audio/x-wav' || base === 'audio/wave') {
    return 'audio/wav';
  }
  if (base === 'audio/webm') {
    return 'audio/webm';
  }
  if (base === 'audio/mpeg' || base === 'audio/mp3') {
    return 'audio/mpeg';
  }
  return 'audio/pcm';
}

/**
 * 解析模型返回的文本，若包含「【用户转写】...」首行则拆分出真实用户转写与教练回复。
 * 严禁把占位符文字视为真实用户发言。
 */
function parseTurnAudioTranscriptReply(rawText: string): {
  userTranscript: string | null;
  assistantReply: string;
} {
  const trimmed = rawText.trim();
  const match = /^【用户转写】\s*([^\n]+)(?:\n+(?:【教练回复】\s*)?([\s\S]*))?$/i.exec(
    trimmed
  );
  if (match && match[1]) {
    const userLine = match[1].trim();
    const replyBody = (match[2] ?? '').trim();
    const validUserTranscript = isPlaceholderTurnTranscript(userLine)
      ? null
      : userLine;
    return {
      userTranscript: validUserTranscript,
      assistantReply: replyBody || trimmed,
    };
  }
  return {
    userTranscript: null,
    assistantReply: trimmed,
  };
}

function createDefaultTtsAdapter(): TurnAudioTtsAdapter {
  return {
    speak: async (text: string) => {
      speakCleanChunkedText(text, {
        respectAutoSpeak: true,
      });
    },
    stop: async () => {
      stopCleanSpeech();
    },
  };
}

export class TurnAudioVoiceProvider implements VoiceProvider {
  readonly transport = 'turn_audio' as const;

  private readonly staticApiKey: string | null;
  private readonly getApiKeyFn?: () => Promise<string | null>;
  private readonly providerId?: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly inputMimeType: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly tts: TurnAudioTtsAdapter;

  constructor(options: TurnAudioVoiceProviderOptions = {}) {
    this.staticApiKey = options.apiKey ?? null;
    this.getApiKeyFn = options.getApiKey;
    this.providerId = options.providerId;
    this.baseUrl = options.baseUrl?.trim() || DEFAULT_TURN_AUDIO_BASE_URL;
    this.model = options.model?.trim() || DEFAULT_TURN_AUDIO_MODEL;
    this.inputMimeType = options.inputMimeType ?? 'audio/pcm;rate=16000';
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.tts = options.tts ?? createDefaultTtsAdapter();
  }

  private async resolveApiKey(): Promise<string | null> {
    const key = this.getApiKeyFn
      ? await this.getApiKeyFn()
      : this.staticApiKey;
    return key?.trim() || null;
  }

  async connect(
    config: TurnAudioSessionConfig
  ): Promise<TurnAudioSessionHandle> {
    let targetHost = '';
    try {
      const parsed = new URL(this.baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('invalid_protocol');
      }
      targetHost = parsed.hostname.toLowerCase();
    } catch {
      const safeBaseUrl = redactSecretFromText(
        this.baseUrl,
        this.staticApiKey
      );
      const mismatchErr = new VoiceEndpointMismatchError(
        `分段音频接口地址协议非法（仅允许 http:// 或 https://）：${safeBaseUrl}`
      );
      config.onError({
        code: 'VOICE_ENDPOINT_MISMATCH',
        message: mismatchErr.message,
      });
      throw mismatchErr;
    }

    if (
      targetHost === DEFAULT_GEMINI_LIVE_HOST &&
      this.providerId &&
      this.providerId.trim().length > 0 &&
      !isGeminiProviderId(this.providerId)
    ) {
      const mismatchErr = new VoiceEndpointMismatchError(
        `端点供应商「${this.providerId}」不支持 Google 分段音频协议，已拒绝向 ${DEFAULT_GEMINI_LIVE_HOST} 发送密钥。请在设置页单独配置 Gemini 语音端点。`
      );
      config.onError({
        code: 'VOICE_ENDPOINT_MISMATCH',
        message: mismatchErr.message,
      });
      throw mismatchErr;
    }

    const apiKey = await this.resolveApiKey();
    const isCustomBase =
      this.baseUrl.replace(/\/+$/, '') !== DEFAULT_TURN_AUDIO_BASE_URL;
    const addressProblem = serviceAddressIssue(
      this.baseUrl,
      'text',
      Boolean(apiKey)
    );
    if (addressProblem) {
      const safeBaseUrl = redactSecretFromText(this.baseUrl, apiKey ?? this.staticApiKey);
      const mismatchErr = new VoiceEndpointMismatchError(
        `分段音频接口地址未通过安全校验（${addressProblem}）：${safeBaseUrl}`
      );
      config.onError({
        code: 'VOICE_ENDPOINT_MISMATCH',
        message: mismatchErr.message,
      });
      throw mismatchErr;
    }

    if (!apiKey && !isCustomBase) {
      const err: VoiceError = {
        code: 'UNAUTHORIZED',
        message:
          '未配置 Google AI Studio API Key，无法启动分段音频模式；可前往设置页配置或使用系统语音兜底。',
      };
      config.onError(err);
      throw new Error(err.message);
    }

    const endpointUrl = buildGenerateContentUrl(this.baseUrl, this.model);
    const emitSanitizedError = (err: VoiceError) => {
      config.onError({
        ...err,
        message: redactSecretFromText(err.message, apiKey),
      });
    };
    const normalizedTools = normalizeGeminiTools(
      config.tools.length > 0 ? config.tools : DEFAULT_GEMINI_VOICE_TOOLS
    );
    const history: GeminiContentTurn[] = [];
    const pendingAudioChunks: Array<{
      data: string;
      mimeType?: VoiceAudioMimeType;
    }> = [];
    let currentSystemInstruction = config.systemInstruction;
    let pendingUserAudioTurn = false;
    let turnCounter = 0;
    let activeTurnId = 0;
    let userTranscriptEmittedTurnId = -1;
    let turnInFlight = false;
    let turnHistoryRollbackLen: number | null = null;
    let activeTurnTransientUserText: {
      turnId: number;
      historyIndex: number;
      fullText: string;
    } | null = null;
    const pendingToolCallIds = new Set<string>();
    const bufferedToolResponses: GeminiContentPart[] = [];
    let closed = false;
    let activeController: AbortController | null = null;
    let callCounter = 0;

    const rollbackUncommittedTurnHistory = () => {
      if (
        turnHistoryRollbackLen !== null &&
        history.length > turnHistoryRollbackLen
      ) {
        history.length = turnHistoryRollbackLen;
      }
      turnHistoryRollbackLen = null;
      activeTurnTransientUserText = null;
    };

    const rollbackFailedTurnHistory = (turnId: number) => {
      if (turnId === activeTurnId) {
        rollbackUncommittedTurnHistory();
      }
    };

    const emitUserAudioTranscriptIfPending = (
      turnId: number,
      extracted?: string | null,
      finalizeTurn = true
    ) => {
      if (!pendingUserAudioTurn || turnId !== activeTurnId) return;
      // 同一回合（含工具调用再回复）严格保证用户转写最多回调 1 次
      if (userTranscriptEmittedTurnId === turnId) {
        if (finalizeTurn) {
          pendingUserAudioTurn = false;
        }
        return;
      }
      const userText = extracted?.trim() ?? '';
      if (userText && !isPlaceholderTurnTranscript(userText)) {
        pendingUserAudioTurn = false;
        userTranscriptEmittedTurnId = turnId;
        config.onTranscript('user', userText);
        return;
      }
      // 严禁在模型未返回真实用户转写时用「（语音发言）」等占位符冒充有效用户发言！
      if (finalizeTurn) {
        pendingUserAudioTurn = false;
      }
    };

    const invokeGenerateContent = async (turnId: number) => {
      if (closed || turnId !== activeTurnId) return;

      if (activeController) {
        activeController.abort();
      }
      const controller = new AbortController();
      activeController = controller;
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, this.timeoutMs);

      try {
        // 仅对当前活跃轮次临时叠加瞬时参考原文摘录；持久 history 始终只保留剥离后的纯净用户发言
        const transientOverlay = activeTurnTransientUserText;
        const requestContents =
          transientOverlay &&
          transientOverlay.turnId === turnId &&
          transientOverlay.historyIndex >= 0 &&
          transientOverlay.historyIndex < history.length &&
          history[transientOverlay.historyIndex]?.role === 'user'
            ? history.map((turn, idx) =>
                idx === transientOverlay.historyIndex
                  ? {
                      role: turn.role,
                      parts: [{ text: transientOverlay.fullText }],
                    }
                  : turn
              )
            : history;

        const requestHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (apiKey) {
          requestHeaders['x-goog-api-key'] = apiKey;
        }
        const response = await this.fetchImpl(endpointUrl, {
          method: 'POST',
          headers: requestHeaders,
          body: JSON.stringify({
            system_instruction: {
              parts: [{ text: currentSystemInstruction }],
            },
            contents: requestContents,
            tools: normalizedTools,
          }),
          signal: controller.signal,
        });

        if (closed || turnId !== activeTurnId) return;

        if (!response.ok) {
          rollbackFailedTurnHistory(turnId);
          pendingUserAudioTurn = false;
          pendingToolCallIds.clear();
          bufferedToolResponses.length = 0;
          turnInFlight = false;
          emitSanitizedError(mapHttpErrorToVoiceError(response.status));
          return;
        }

        const payload = (await response.json()) as {
          candidates?: Array<{
            content?: {
              parts?: Array<{
                text?: string;
                inlineData?: { mimeType?: string; data?: string };
                functionCall?: { name?: string; args?: Record<string, unknown> };
              }>;
            };
          }>;
        };

        if (closed || turnId !== activeTurnId) return;

        const parts = payload.candidates?.[0]?.content?.parts ?? [];
        if (parts.length === 0) {
          rollbackFailedTurnHistory(turnId);
          pendingUserAudioTurn = false;
          pendingToolCallIds.clear();
          bufferedToolResponses.length = 0;
          turnInFlight = false;
          emitSanitizedError({
            code: 'INVALID_RESPONSE',
            message: '分段音频接口未返回有效回复，请重试。',
          });
          return;
        }

        const modelPartsToRecord: GeminiContentPart[] = [];
        let hasToolCall = false;
        const textSegments: string[] = [];
        const pendingToolCalls: VoiceToolCall[] = [];

        for (const part of parts) {
          if (part.functionCall && isSupportedToolName(part.functionCall.name)) {
            hasToolCall = true;
            callCounter += 1;
            const callId = `turn-call-${callCounter}`;
            const args =
              part.functionCall.args &&
              typeof part.functionCall.args === 'object' &&
              !Array.isArray(part.functionCall.args)
                ? part.functionCall.args
                : {};

            modelPartsToRecord.push({
              functionCall: {
                name: part.functionCall.name,
                args,
              },
            });

            pendingToolCalls.push({
              id: callId,
              name: part.functionCall.name,
              args,
            });
          }

          if (part.inlineData?.data) {
            config.onAudioOut(part.inlineData.data);
          }

          if (typeof part.text === 'string' && part.text.trim()) {
            const trimmed = part.text.trim();
            textSegments.push(trimmed);
            modelPartsToRecord.push({ text: trimmed });
          }
        }

        if (modelPartsToRecord.length > 0) {
          history.push({ role: 'model', parts: modelPartsToRecord });
        }

        if (hasToolCall) {
          const joinedHint = textSegments.join('\n');
          const parsedHint = joinedHint
            ? parseTurnAudioTranscriptReply(joinedHint)
            : { userTranscript: null, assistantReply: '' };
          // 工具调用轮先记录尚未结束本轮的待回应工具 ID；若已有真实用户转写则至多回调 1 次，且绝不提前触发 onTurnComplete
          emitUserAudioTranscriptIfPending(
            turnId,
            parsedHint.userTranscript,
            false
          );
          for (const toolCall of pendingToolCalls) {
            pendingToolCallIds.add(toolCall.id);
          }
          for (const toolCall of pendingToolCalls) {
            config.onToolCall(toolCall);
          }
          return;
        }

        if (textSegments.length > 0) {
          const parsedReply = parseTurnAudioTranscriptReply(
            textSegments.join('\n')
          );
          // 触发教练回复前仅在当前回合尚未回调且提取到真实转写时回调 onTranscript('user', ...)；缺转写不伪造占位发言
          emitUserAudioTranscriptIfPending(
            turnId,
            parsedReply.userTranscript,
            true
          );
          config.onTranscript('assistant', parsedReply.assistantReply);
          await this.tts.speak(parsedReply.assistantReply);
        } else {
          emitUserAudioTranscriptIfPending(turnId, null, true);
        }

        // 仅在整个回合（含所有工具响应完成后）才结束本轮
        if (!closed && turnId === activeTurnId) {
          turnHistoryRollbackLen = null;
          activeTurnTransientUserText = null;
          turnInFlight = false;
          config.onTurnComplete?.();
        }
      } catch (err) {
        if (closed || turnId !== activeTurnId) return;
        if (timedOut) {
          rollbackFailedTurnHistory(turnId);
          pendingUserAudioTurn = false;
          pendingToolCallIds.clear();
          bufferedToolResponses.length = 0;
          turnInFlight = false;
          emitSanitizedError({
            code: 'TIMEOUT',
            message: '分段音频理解超时（超过 30 秒），请重试或切换文字模式。',
          });
          return;
        }
        const isAbort =
          err instanceof Error &&
          (err.name === 'AbortError' ||
            err.message.toLowerCase().includes('abort'));
        if (isAbort) {
          rollbackFailedTurnHistory(turnId);
          pendingAudioChunks.length = 0;
          pendingUserAudioTurn = false;
          pendingToolCallIds.clear();
          bufferedToolResponses.length = 0;
          turnInFlight = false;
          return;
        }

        rollbackFailedTurnHistory(turnId);
        pendingUserAudioTurn = false;
        pendingToolCallIds.clear();
        bufferedToolResponses.length = 0;
        turnInFlight = false;
        emitSanitizedError({
          code: 'NETWORK_ERROR',
          message: '分段音频网络请求失败，请检查网络连接或中转地址配置。',
        });
      } finally {
        clearTimeout(timer);
        if (activeController === controller) {
          activeController = null;
        }
      }
    };

    const handle: TurnAudioSessionHandle = {
      transport: 'turn_audio',
      sendAudioChunk: (
        audioBase64: string,
        mimeType?: VoiceAudioMimeType
      ) => {
        if (closed || !audioBase64 || !audioBase64.trim()) return;
        // 仅在内存中缓冲音频分片及其真实 MIME 类型，待 commitUtterance() 整段提交时发 1 次请求
        pendingAudioChunks.push({
          data: audioBase64.trim(),
          mimeType,
        });
      },
      commitUtterance: async () => {
        if (closed) {
          throw new Error('分段音频会话已关闭，无法继续提交语音，请重新连线。');
        }
        if (pendingAudioChunks.length === 0) return;

        const chunks = pendingAudioChunks.splice(0, pendingAudioChunks.length);
        const mergedBase64 = mergeBase64Chunks(chunks.map((c) => c.data));
        if (!mergedBase64) return;

        const explicitChunkMime = [...chunks]
          .reverse()
          .find((c) => c.mimeType !== undefined)?.mimeType;

        // 优先通过真实容器魔数（ftyp/RIFF/ADTS/EBML/ID3）识别格式；若分片已明确声明 audio/pcm 则不做 ADTS 嗅探以防合法 PCM 误判
        let magicMime: VoiceAudioMimeType | null = null;
        if (explicitChunkMime !== 'audio/pcm') {
          try {
            magicMime = detectAudioMimeFromBytes(base64ToBytes(mergedBase64));
          } catch {
            magicMime = null;
          }
        }

        const resolvedMime: VoiceAudioMimeType = magicMime
          ? magicMime
          : explicitChunkMime
            ? normalizeTurnAudioMimeType(explicitChunkMime)
            : normalizeTurnAudioMimeType(this.inputMimeType);

        // 仅当确认为无容器魔数的裸 PCM 时才封装 WAV 头；M4A/MP4/AAC/WAV/WebM/MP3 严禁二次包 WAV 头！
        const isRawPcm = resolvedMime === 'audio/pcm' && magicMime === null;
        const audioData = isRawPcm
          ? createWavFromPcm16Base64(mergedBase64)
          : mergedBase64;
        const wireMimeType = isRawPcm ? 'audio/wav' : resolvedMime;

        // 若上一回合尚未完成即发起新语音回合，先回滚上一回合未提交历史并中止旧请求，避免残留旧音频
        if (turnInFlight) {
          rollbackUncommittedTurnHistory();
          if (activeController) {
            activeController.abort();
            activeController = null;
          }
        }

        turnCounter += 1;
        const thisTurnId = turnCounter;
        activeTurnId = thisTurnId;
        turnInFlight = true;
        turnHistoryRollbackLen = history.length;
        activeTurnTransientUserText = null;
        pendingUserAudioTurn = true;
        pendingToolCallIds.clear();
        bufferedToolResponses.length = 0;

        history.push({
          role: 'user',
          parts: [
            {
              inline_data: {
                mime_type: wireMimeType,
                data: audioData,
              },
            },
            {
              text: '请认真聆听这段语音的内容、语速与语气。若直接文字回应，请首行用「【用户转写】...」记录用户原话，下一行再给出自然简短的教练口语回复；若需查库请先调用工具。',
            },
          ],
        });

        await invokeGenerateContent(thisTurnId);
      },
      sendTextTurn: async (text: string) => {
        if (closed) {
          throw new Error('分段音频会话已关闭，无法继续发送内容，请重新连线。');
        }
        const trimmed = text.trim();
        if (!trimmed) return;

        // 若上一回合（尤其是未完成/取消的语音上传）仍在途，先回滚其未提交历史并清理音频缓冲，绝不让文字回合夹带旧音频
        if (turnInFlight || turnHistoryRollbackLen !== null) {
          rollbackUncommittedTurnHistory();
          if (activeController) {
            activeController.abort();
            activeController = null;
          }
        }
        pendingAudioChunks.length = 0;

        turnCounter += 1;
        const thisTurnId = turnCounter;
        activeTurnId = thisTurnId;
        turnInFlight = true;
        turnHistoryRollbackLen = history.length;
        pendingUserAudioTurn = false;
        userTranscriptEmittedTurnId = thisTurnId;
        pendingToolCallIds.clear();
        bufferedToolResponses.length = 0;

        const sanitizedText = stripTransientGroundingBlockForHistory(trimmed);
        const hasTransientGrounding = sanitizedText !== trimmed;

        if (sanitizedText) {
          config.onTranscript('user', sanitizedText);
        }
        const historyIndex = history.length;
        history.push({
          role: 'user',
          parts: [{ text: sanitizedText || '(本轮已附瞬时参考依据)' }],
        });
        activeTurnTransientUserText = hasTransientGrounding
          ? {
              turnId: thisTurnId,
              historyIndex,
              fullText: trimmed,
            }
          : null;

        await invokeGenerateContent(thisTurnId);
      },
      clearHistory: () => {
        if (closed) return;
        const hadInFlightTurn = turnInFlight;
        turnInFlight = false;
        turnHistoryRollbackLen = null;
        activeTurnTransientUserText = null;
        turnCounter += 1;
        activeTurnId = turnCounter;
        history.length = 0;
        pendingAudioChunks.length = 0;
        pendingUserAudioTurn = false;
        pendingToolCallIds.clear();
        bufferedToolResponses.length = 0;
        if (activeController) {
          activeController.abort();
          activeController = null;
        }
        if (hadInFlightTurn) {
          config.onTurnComplete?.();
        }
      },
      updateContext: (systemInstruction: string) => {
        if (closed) {
          throw new Error('分段音频会话已关闭，请重新连线以加载新文档上下文。');
        }
        const trimmed = systemInstruction.trim();
        if (trimmed) {
          const hadInFlightTurn = turnInFlight;
          turnInFlight = false;
          turnHistoryRollbackLen = null;
          activeTurnTransientUserText = null;
          currentSystemInstruction = trimmed;
          // 同步清理旧上下文历史与缓冲，避免后续请求重复提交含旧卡片/旧批注的对话历史
          turnCounter += 1;
          activeTurnId = turnCounter;
          history.length = 0;
          pendingAudioChunks.length = 0;
          pendingUserAudioTurn = false;
          pendingToolCallIds.clear();
          bufferedToolResponses.length = 0;
          if (activeController) {
            activeController.abort();
            activeController = null;
          }
          if (hadInFlightTurn) {
            config.onTurnComplete?.();
          }
        }
      },
      sendToolResponse: (callId: string, name: string, result: unknown) => {
        if (closed || !turnInFlight || !pendingToolCallIds.has(callId)) return;
        const responseObj =
          result !== null &&
          typeof result === 'object' &&
          !Array.isArray(result)
            ? (result as Record<string, unknown>)
            : { result };

        bufferedToolResponses.push({
          functionResponse: {
            name,
            response: responseObj,
          },
        });
        pendingToolCallIds.delete(callId);

        if (pendingToolCallIds.size === 0) {
          const responseParts = bufferedToolResponses.splice(
            0,
            bufferedToolResponses.length
          );
          const turnIdForFollowUp = activeTurnId;

          if (!config.beforeFollowUpRequest) {
            history.push({
              role: 'user',
              parts: responseParts,
            });
            void invokeGenerateContent(turnIdForFollowUp);
            return;
          }

          void (async () => {
            let allowed = false;
            try {
              allowed = Boolean(await config.beforeFollowUpRequest!());
            } catch {
              allowed = false;
            }
            if (closed || turnIdForFollowUp !== activeTurnId) {
              return;
            }
            if (!allowed) {
              rollbackFailedTurnHistory(turnIdForFollowUp);
              pendingUserAudioTurn = false;
              pendingToolCallIds.clear();
              bufferedToolResponses.length = 0;
              turnInFlight = false;
              emitSanitizedError({
                code: 'PRIVACY_REVOKED',
                message:
                  '部分资料权限已变更为仅本机使用，已取消本次在线续发。',
              });
              return;
            }
            history.push({
              role: 'user',
              parts: responseParts,
            });
            await invokeGenerateContent(turnIdForFollowUp);
          })();
        }
      },
      interrupt: () => {
        const hadInFlightTurn = turnInFlight;
        // 中断/取消时立即回滚未提交的本轮用户消息（含录音 inline_data），防止后续文字或语音请求重带旧音频
        rollbackUncommittedTurnHistory();
        turnInFlight = false;
        turnCounter += 1;
        activeTurnId = turnCounter;
        pendingAudioChunks.length = 0;
        pendingUserAudioTurn = false;
        pendingToolCallIds.clear();
        bufferedToolResponses.length = 0;
        if (activeController) {
          activeController.abort();
          activeController = null;
        }
        void this.tts.stop();
        if (hadInFlightTurn) {
          config.onTurnComplete?.();
        }
      },
      close: async () => {
        const hadInFlightTurn = turnInFlight;
        closed = true;
        turnInFlight = false;
        turnHistoryRollbackLen = null;
        activeTurnTransientUserText = null;
        currentSystemInstruction = '';
        turnCounter += 1;
        activeTurnId = turnCounter;
        pendingAudioChunks.length = 0;
        pendingUserAudioTurn = false;
        pendingToolCallIds.clear();
        bufferedToolResponses.length = 0;
        if (activeController) {
          activeController.abort();
          activeController = null;
        }
        await this.tts.stop();
        history.length = 0;
        if (hadInFlightTurn) {
          config.onTurnComplete?.();
        }
      },
    };

    return handle;
  }
}
