import { isGoogleVoiceEndpoint } from '../../domain/serviceAddress';
import { DEFAULT_FEATURED_LIVE_VOICE } from '../../content/voicePalette';
import type { EndpointConfigStore, SecretStore } from '../../ports/secretStore';
import { splitTextForChunkedSpeech } from '../../platform/ttsEngine';
import { concatPcm16Base64Chunks } from './webAudioBridge';

const HOST = 'https://generativelanguage.googleapis.com';
import {
  GOOGLE_NARRATION_FALLBACK_MODELS as STREAM_MODELS,
  GOOGLE_NARRATION_MODEL as MODEL,
} from '../../content/googleModels';
const MAX_CHARS = 200;
export const CHAPTER_NARRATION_MAX_CHARS = 1400;
const STREAM_MAX_CHARS = 1600;
const MAX_ENCODED = 6_400_000;
/** 仅限需要返回完整片段的听书请求，超限必须报错，禁止保存截断的录音。 */
export const STREAM_COLLECT_MAX_BYTES = 16_000_000;
const TIMEOUT_MS = 40_000;
const STREAM_FIRST_CHUNK_TIMEOUT_MS = 35_000;
const STREAM_IDLE_TIMEOUT_MS = 28_000;
const STREAM_HARD_MAX_TIMEOUT_MS = 360_000;
const MODEL_QUOTA_COOLDOWN_MS = 10 * 60_000;
const modelCooldownUntil = new Map<string, number>();

export function resetNarrationModelCooldownsForTests(): void {
  modelCooldownUntil.clear();
}

export interface ChapterNarrationParagraphSpan {
  paragraphIndex: number;
  charStart: number;
  charEnd: number;
}

export interface ChapterNarrationBatch {
  text: string;
  startParagraphIndex: number;
  endParagraphIndex: number;
  totalChars: number;
  paragraphSpans: ChapterNarrationParagraphSpan[];
}
export const NARRATION_PRIVATE = '仅本机内容不会发送给在线朗读服务。';
export const NARRATION_SETUP = '请先在对话页连接 Google 语音服务。';
export type NarrationPart = {
  text: string;
  localOnly: boolean;
  voice: string;
  signal: AbortSignal;
};

interface Access {
  endpointConfigStore: Pick<EndpointConfigStore, 'getActiveVoiceEndpoint'>;
  secretStore: Pick<SecretStore, 'getApiKey'>;
}

export { isGoogleVoiceEndpoint };

export function narrationPieces(paragraph: string, maxChars = MAX_CHARS): string[] {
  const limit = Math.max(40, Math.floor(maxChars));
  const out: string[] = [];
  for (const part of splitTextForChunkedSpeech(paragraph, limit)) {
    const last = out.at(-1);
    if (last && last.length + part.length <= limit) out[out.length - 1] = last + part;
    else out.push(part);
  }
  return out;
}

/**
 * 按真实中文朗读发音时长估算一段文字的“口语权重单位”：
 * - 中文汉字按 1.0 单位，数字按 0.85 单位，英文字母按 0.35 单位；
 * - 句末停顿（。！？；）按 0.85，句中停顿（，、：）按 0.45；
 * - 引号、括号、书名号、空白等不发声符号计 0，避免对话/注释段落导致高亮明显滞后。
 */
export function estimateSpokenUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    if (/[\s“”‘’"'《》〈〉【】（）()[\]{}<>·•\-—_~`]/u.test(ch)) {
      continue;
    }
    if (/[。！？!?；;]/u.test(ch)) {
      units += 0.85;
    } else if (/[，、,：:…]/u.test(ch)) {
      units += 0.45;
    } else if (/[A-Za-z]/u.test(ch)) {
      units += 0.35;
    } else if (/[0-9]/u.test(ch)) {
      units += 0.85;
    } else {
      units += 1;
    }
  }
  return Math.max(1, units);
}

/**
 * 将整节/整章多段正文按段落边界合并为极少数大片（默认 1400 字/片）：
 * - 绝大多数章节（< 1400 字）仅合成 1 片，1 次请求一口气连贯流式念完，极大节省 API 次数；
 * - 超长章节按段落边界平滑续片，避免单次超出模型音频输出上限而被截断；
 * - 每片按真实口语发音权重记录起止位置，确保流式高亮切换紧贴语音节奏。
 */
export function buildChapterNarrationBatches(
  paragraphs: readonly string[],
  startIndex = 0,
  maxChars = CHAPTER_NARRATION_MAX_CHARS
): ChapterNarrationBatch[] {
  const limit = Math.max(200, Math.floor(maxChars));
  const safeStart = Math.max(0, Math.min(Math.floor(startIndex), paragraphs.length));
  const batches: ChapterNarrationBatch[] = [];
  let bufText = '';
  let bufStart = -1;
  let bufEnd = -1;
  let bufSpans: ChapterNarrationParagraphSpan[] = [];
  let bufCharCursor = 0;

  const flush = () => {
    if (bufText && bufStart >= 0) {
      batches.push({
        text: bufText,
        startParagraphIndex: bufStart,
        endParagraphIndex: bufEnd,
        totalChars: Math.max(1, bufCharCursor),
        paragraphSpans: bufSpans,
      });
    }
    bufText = '';
    bufStart = -1;
    bufEnd = -1;
    bufSpans = [];
    bufCharCursor = 0;
  };

  for (let i = safeStart; i < paragraphs.length; i += 1) {
    const clean = (paragraphs[i] ?? '').trim();
    if (!clean) continue;

    if (clean.length > limit) {
      flush();
      for (const piece of narrationPieces(clean, limit)) {
        const pieceUnits = estimateSpokenUnits(piece);
        batches.push({
          text: piece,
          startParagraphIndex: i,
          endParagraphIndex: i,
          totalChars: Math.max(1, pieceUnits),
          paragraphSpans: [{ paragraphIndex: i, charStart: 0, charEnd: pieceUnits }],
        });
      }
      continue;
    }

    const spokenUnits = estimateSpokenUnits(clean);
    if (!bufText) {
      bufText = clean;
      bufStart = i;
      bufEnd = i;
      bufSpans = [{ paragraphIndex: i, charStart: 0, charEnd: spokenUnits }];
      bufCharCursor = spokenUnits;
    } else if (bufText.length + 2 + clean.length <= limit) {
      // 段间自然换气停顿约 ~0.35 秒（折合 ~1.8 个中文口语单位），避免过长停顿权重拖慢切段
      const pauseWeight = 1.8;
      const charStart = bufCharCursor + pauseWeight;
      const charEnd = charStart + spokenUnits;
      bufText = `${bufText}\n\n${clean}`;
      bufEnd = i;
      bufSpans.push({ paragraphIndex: i, charStart, charEnd });
      bufCharCursor = charEnd;
    } else {
      flush();
      bufText = clean;
      bufStart = i;
      bufEnd = i;
      bufSpans = [{ paragraphIndex: i, charStart: 0, charEnd: spokenUnits }];
      bufCharCursor = spokenUnits;
    }
  }

  flush();
  return batches;
}

// Gemini 中文流式 TTS 实测平均语速约 5.0~5.3 口语单位/秒（剔除不发声符号后）
const DEFAULT_STREAMING_UNITS_PER_SEC = 5.15;

/**
 * 根据流式播放器当前已播出的真实音频秒数，将整章连读进度精准映射到对应正文段落索引：
 * - 流式接收完成后，扣除尾部静音再按 `playedSec / effectiveSec` 精确比例定位段落；
 * - 流式边收边播期间，按校准后的中文自然语速（~5.15 口语单位/秒）紧贴语音推进。
 */
export function resolveChapterBatchParagraphIndex(
  batch: ChapterNarrationBatch,
  playedSec: number,
  receivedSec: number,
  streamDone: boolean
): number {
  const spans = batch.paragraphSpans;
  if (!spans || spans.length === 0) return batch.startParagraphIndex;
  if (spans.length === 1) return spans[0]!.paragraphIndex;
  const safePlayed = Math.max(0, Number.isFinite(playedSec) ? playedSec : 0);
  const totalUnits = Math.max(1, batch.totalChars);

  let estimatedUnitOffset: number;
  if (streamDone && Number.isFinite(receivedSec) && receivedSec > 0.2) {
    // 扣除 TTS 尾部常见 0.3~0.45 秒静音尾音，避免前面所有段落的切换点整体后移
    const trailingSilenceSec = Math.min(0.45, receivedSec * 0.03);
    const effectiveTotalSec = Math.max(0.2, receivedSec - trailingSilenceSec);
    const ratio = Math.max(0, Math.min(0.999, safePlayed / effectiveTotalSec));
    estimatedUnitOffset = ratio * totalUnits;
  } else {
    estimatedUnitOffset = Math.min(
      totalUnits - 0.01,
      safePlayed * DEFAULT_STREAMING_UNITS_PER_SEC
    );
  }

  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i]!;
    if (estimatedUnitOffset < span.charEnd) {
      return span.paragraphIndex;
    }
  }
  return spans[spans.length - 1]!.paragraphIndex;
}

export class NarrationError extends Error {}

function requestError(status: number): NarrationError {
  if (status === 401 || status === 403 || status === 400) {
    return new NarrationError('无法使用此密钥朗读，请检查密钥和模型权限。');
  }
  if (status === 429) return new NarrationError('朗读额度不足或请求太频繁，请稍后重试。');
  if (status === 404) return new NarrationError('此账号暂不支持当前朗读模型。');
  return new NarrationError('朗读服务暂时不可用，请稍后重试。');
}

function audioFromResponse(raw: unknown): string {
  type Output = { candidates?: Array<{ finishReason?: string; content?: {
    parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
  } }> };
  const first = (raw as Output | null)?.candidates?.[0];
  const audio = first?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
  const data = audio?.data;
  // Gemini TTS returns mono raw little-endian 16-bit, 24 kHz. Reject partial
  // responses. Never treat blocked text, an error body or a truncated clip as a read.
  if ((first?.finishReason && first.finishReason !== 'STOP') ||
      !/^audio\/(?:l16|pcm)(?:;|$)/i.test(audio?.mimeType ?? '') ||
      !/;\s*rate=24000(?:;|$)/i.test(audio?.mimeType ?? '') ||
      typeof data !== 'string' || data.length < 1024 || data.length > MAX_ENCODED ||
      data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+=*$/u.test(data) ||
      /^A+=*$/u.test(data)) {
    throw new NarrationError('没有收到完整语音，请重试或换一段文字。');
  }
  return data;
}

function extractChunkFromCandidate(raw: unknown): {
  data: string | null;
  finishReason?: string;
  invalidMime?: boolean;
} {
  type Output = {
    candidates?: Array<{
      finishReason?: string;
      content?: {
        parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }>;
      };
    }>;
  };
  const first = (raw as Output | null)?.candidates?.[0];
  const audio = first?.content?.parts?.find((part) => part.inlineData?.data)?.inlineData;
  const finishReason = first?.finishReason;
  if (!audio?.data) {
    return { data: null, finishReason };
  }
  const mime = audio.mimeType ?? '';
  if (
    !/^audio\/(?:l16|pcm)(?:;|$)/i.test(mime) ||
    !/;\s*rate=24000(?:;|$)/i.test(mime) ||
    typeof audio.data !== 'string' ||
    audio.data.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+=*$/u.test(audio.data)
  ) {
    return { data: null, finishReason, invalidMime: true };
  }
  return { data: audio.data, finishReason };
}

function buildNarrationRequestBody(text: string, voiceName: string): string {
  // 专用 TTS 模型（尤其是 gemini-3.8-flash-lite-tts）会直接逐字朗读 contents 文本；
  // 绝不能拼接中文指令前缀，否则模型会把指令一并当成正文念出来。
  return JSON.stringify({
    contents: [{ parts: [{ text }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
    },
  });
}

export interface StreamNarrationOptions {
  /** 单次请求最大字符数（默认 1600，用于整章大片流式连读） */
  maxChars?: number;
  /** 是否收集并返回拼接后的完整 Base64 PCM（真流式边收边播传 false 可省内存且无时长截断上限） */
  collectPcm?: boolean;
}

/**
 * SSE 真流式 TTS 朗读：
 * - 优先使用低延迟流式模型（gemini-3.8-flash-lite-tts，首包约 1.3s），遇到 429/404/400 自动切换独立额度池的备用 TTS 模型；
 * - 采用空闲超时（每收到一帧音频自动续期），整章 2~5 分钟连续流式传输也不会中途超时；
 * - 严格遵守隐私红线：localOnly 零外发、仅直连已验 Google 端点、密钥仅放请求头。
 */
export async function streamNarration(
  access: Access,
  input: NarrationPart,
  onChunk: (pcm24Base64: string) => void,
  post: typeof fetch = fetch,
  options?: StreamNarrationOptions
): Promise<string> {
  if (input.localOnly) throw new NarrationError(NARRATION_PRIVATE);
  const maxChars = options?.maxChars ?? STREAM_MAX_CHARS;
  const collectPcm = options?.collectPcm !== false;
  if (!input.text.trim() || input.text.length > maxChars) {
    throw new NarrationError('请选择一小段文字。');
  }
  const scope = new AbortController();
  const abort = () => scope.abort();
  if (input.signal.aborted) throw new NarrationError('已取消朗读。');
  input.signal.addEventListener('abort', abort, { once: true });

  let idleTimer: ReturnType<typeof setTimeout> | null = setTimeout(
    abort,
    STREAM_FIRST_CHUNK_TIMEOUT_MS
  );
  const hardTimer = setTimeout(abort, STREAM_HARD_MAX_TIMEOUT_MS);
  const bumpIdleTimer = () => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(abort, STREAM_IDLE_TIMEOUT_MS);
  };

  try {
    const voiceService = await access.endpointConfigStore.getActiveVoiceEndpoint();
    if (!isGoogleVoiceEndpoint(voiceService)) throw new NarrationError(NARRATION_SETUP);
    const key = (await access.secretStore.getApiKey(voiceService.id))?.trim();
    if (!key) throw new NarrationError(NARRATION_SETUP);
    if (scope.signal.aborted) throw new Error();

    const requestedVoice = input.voice.trim() || DEFAULT_FEATURED_LIVE_VOICE;
    const now = Date.now();
    // 优先使用未处于 429 冷却期的 TTS 模型；若全部冷却则按原序再试一次
    const activeModels = STREAM_MODELS.filter(
      (m) => (modelCooldownUntil.get(m) ?? 0) <= now
    );
    const orderedModels: readonly string[] =
      activeModels.length > 0 ? activeModels : STREAM_MODELS;

    let res: Response | null = null;
    let lastStatus = 503;

    modelLoop: for (let mi = 0; mi < orderedModels.length; mi += 1) {
      const model = orderedModels[mi]!;
      const voicesToTry =
        requestedVoice !== DEFAULT_FEATURED_LIVE_VOICE
          ? [requestedVoice, DEFAULT_FEATURED_LIVE_VOICE]
          : [requestedVoice];

      for (let vi = 0; vi < voicesToTry.length; vi += 1) {
        const voice = voicesToTry[vi]!;
        const candidateRes = await post(
          HOST + '/v1beta/models/' + model + ':streamGenerateContent?alt=sse',
          {
            method: 'POST',
            signal: scope.signal,
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            credentials: 'omit',
            redirect: 'error',
            body: buildNarrationRequestBody(input.text, voice),
          }
        );
        if (candidateRes.ok) {
          res = candidateRes;
          break modelLoop;
        }
        lastStatus = candidateRes.status;
        if (scope.signal.aborted) break modelLoop;

        // 429 限额/频控：标记当前模型冷却 10 分钟，立刻无缝切换到下一个独立额度池的 TTS 模型
        if (candidateRes.status === 429) {
          modelCooldownUntil.set(model, Date.now() + MODEL_QUOTA_COOLDOWN_MS);
          if (mi < orderedModels.length - 1) {
            continue modelLoop;
          }
          throw new NarrationError(
            '当前流式 TTS 免费额度已用完或请求太频繁，可切换「实时极速」或「设备语音朗读」，或稍后重试。'
          );
        }

        // 404 当前模型不可用：直接跳到下一个模型
        if (candidateRes.status === 404) {
          if (mi < orderedModels.length - 1) {
            continue modelLoop;
          }
          throw requestError(404);
        }

        // 400 可能是音色不被该模型支持：先回退默认音色，再尝试下一模型
        if (candidateRes.status === 400) {
          if (vi < voicesToTry.length - 1) {
            continue;
          }
          if (mi < orderedModels.length - 1) {
            continue modelLoop;
          }
          throw requestError(400);
        }

        // 401/403/5xx 直接报错不浪费额度
        throw requestError(candidateRes.status);
      }
    }

    if (!res) throw requestError(lastStatus);

    const chunks: string[] = [];
    let totalEncodedLen = 0;
    let hasNonSilentChunk = false;
    let lastFinishReason: string | undefined;

    const handleSsePayload = (jsonText: string) => {
      const trimmed = jsonText.trim();
      if (!trimmed || trimmed === '[DONE]') return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return;
      }
      const extracted = extractChunkFromCandidate(parsed);
      if (extracted.finishReason) {
        lastFinishReason = extracted.finishReason;
      }
      if (extracted.invalidMime) {
        throw new NarrationError('没有收到完整语音，请重试或换一段文字。');
      }
      if (extracted.data) {
        bumpIdleTimer();
        totalEncodedLen += extracted.data.length;
        if (!hasNonSilentChunk && !/^A+=*$/u.test(extracted.data)) {
          hasNonSilentChunk = true;
        }
        if (collectPcm) {
          const maxCollectEncoded = Math.ceil((STREAM_COLLECT_MAX_BYTES * 4) / 3);
          if (totalEncodedLen > maxCollectEncoded) {
            throw new NarrationError('单次朗读音频过长，请分段重试。');
          }
          chunks.push(extracted.data);
        }
        onChunk(extracted.data);
      }
    };

    const reader = res.body?.getReader?.();
    if (reader) {
      const decoder = new TextDecoder('utf-8');
      let lineBuf = '';
      try {
        while (true) {
          if (scope.signal.aborted) throw new Error();
          const { done, value } = await reader.read();
          if (done) break;
          lineBuf += decoder.decode(value, { stream: true });
          const lines = lineBuf.split(/\r?\n/);
          lineBuf = lines.pop() ?? '';
          for (const line of lines) {
            if (line.startsWith('data:')) {
              handleSsePayload(line.slice(5));
            }
          }
        }
        const tail = lineBuf + decoder.decode();
        for (const line of tail.split(/\r?\n/)) {
          if (line.startsWith('data:')) {
            handleSsePayload(line.slice(5));
          }
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
      }
    } else {
      const fullText = await res.text();
      if (scope.signal.aborted) throw new Error();
      const lines = fullText.split(/\r?\n/);
      let matchedSse = false;
      for (const line of lines) {
        if (line.startsWith('data:')) {
          matchedSse = true;
          handleSsePayload(line.slice(5));
        }
      }
      if (!matchedSse) {
        const single = audioFromResponse(JSON.parse(fullText));
        if (collectPcm) chunks.push(single);
        totalEncodedLen = single.length;
        hasNonSilentChunk = true;
        onChunk(single);
      }
    }

    if (scope.signal.aborted) throw new Error();
    if (
      (lastFinishReason && lastFinishReason !== 'STOP') ||
      totalEncodedLen < 1024 ||
      !hasNonSilentChunk
    ) {
      throw new NarrationError('没有收到完整语音，请重试或换一段文字。');
    }
    if (!collectPcm) {
      return '';
    }
    const merged = concatPcm16Base64Chunks(chunks, STREAM_COLLECT_MAX_BYTES);
    if (!merged || merged.length < 1024 || /^A+=*$/u.test(merged)) {
      throw new NarrationError('没有收到完整语音，请重试或换一段文字。');
    }
    return merged;
  } catch (e) {
    if (input.signal.aborted) throw new NarrationError('已取消朗读。');
    if (scope.signal.aborted) throw new NarrationError('朗读请求超时，请稍后重试。');
    if (e instanceof NarrationError) throw e;
    throw new NarrationError('朗读请求失败，请检查网络后重试。');
  } finally {
    if (idleTimer !== null) clearTimeout(idleTimer);
    clearTimeout(hardTimer);
    input.signal.removeEventListener('abort', abort);
  }
}

/** Read only the explicitly selected voice credential. No chat key, URL parameter
 * or arbitrary proxy. Neither a vendor error body nor a prompt enters UI/logs. */
export async function requestNarration(
  access: Access,
  input: NarrationPart,
  post: typeof fetch = fetch
): Promise<string> {
  if (input.localOnly) throw new NarrationError(NARRATION_PRIVATE);
  if (!input.text.trim() || input.text.length > MAX_CHARS) throw new NarrationError('请选择一小段文字。');
  const scope = new AbortController();
  const abort = () => scope.abort();
  if (input.signal.aborted) throw new NarrationError('已取消朗读。');
  input.signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, TIMEOUT_MS);
  try {
    const voiceService = await access.endpointConfigStore.getActiveVoiceEndpoint();
    if (!isGoogleVoiceEndpoint(voiceService)) throw new NarrationError(NARRATION_SETUP);
    const key = (await access.secretStore.getApiKey(voiceService.id))?.trim();
    if (!key) throw new NarrationError(NARRATION_SETUP);
    if (scope.signal.aborted) throw new Error();
    const sendRequest = (voiceName: string) =>
      post(HOST + '/v1beta/models/' + MODEL + ':generateContent', {
        method: 'POST',
        signal: scope.signal,
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        credentials: 'omit',
        redirect: 'error',
        body: buildNarrationRequestBody(input.text, voiceName),
      });
    const requestedVoice = input.voice.trim() || DEFAULT_FEATURED_LIVE_VOICE;
    let res = await sendRequest(requestedVoice);
    // 若用户从 Live 全量目录选了 TTS 预览模型暂未收录的音色导致 400，回退默认兼容音色重试一次
    if (res.status === 400 && requestedVoice !== DEFAULT_FEATURED_LIVE_VOICE && !scope.signal.aborted) {
      res = await sendRequest(DEFAULT_FEATURED_LIVE_VOICE);
    }
    if (!res.ok) throw requestError(res.status);
    const payload: unknown = await res.json();
    if (scope.signal.aborted) throw new Error();
    return audioFromResponse(payload);
  } catch (e) {
    if (input.signal.aborted) throw new NarrationError('已取消朗读。');
    if (scope.signal.aborted) throw new NarrationError('朗读请求超时，请稍后重试。');
    if (e instanceof NarrationError) throw e;
    throw new NarrationError('朗读请求失败，请检查网络后重试。');
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener('abort', abort);
  }
}
