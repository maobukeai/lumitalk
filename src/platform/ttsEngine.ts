/**
 * 晴语（LumiTalk）v5.4.0 本地口语朗读与语音优选核心引擎。
 *
 * 职责：
 * 1. 运行时语音偏好共享（音色 ID、语速 0.75~1.6x、自动朗读开关），避免 Store 与平台层循环依赖；
 * 2. 口语朗读文本清洗（剔除元数据行、Emoji、Markdown、说明括注，自然转换示范引导）；
 * 3. 按句流式切分（保留句末标点语调、合并过短碎句、拆分超长单句）；
 * 4. 中文神经语音打分与优选（优先 Microsoft Xiaoxiao/Yunxi Natural 等神经音色，兼容手动指定）；
 * 5. 跨平台按句流式播报与单调递增 token 零延迟打断（兼容 Web Speech API 与 Expo Speech）。
 *
 * Metro 打包红线：
 * - 严禁动态 `require(var)`，原生 `expo-speech` 仅通过静态字面量在 `try/catch` 中按需加载。
 */

import { loadLivePcm } from './livePcm';

export const LOCAL_VOICE_MISSING =
  '未找到合适的离线中文音色。请下载高品质普通话语音包，或选择自己跟读。';

export interface LocalTtsVoiceOption {
  id: string;
  name: string;
  lang: string;
  score: number;
  isNeuralOrNatural: boolean;
  localService: boolean;
  platform: 'web' | 'native';
}

export interface RuntimeSpeechPreferences {
  localTtsVoiceId: string | null;
  ttsRate: number;
  autoSpeakReplies: boolean;
}

export interface TtsVoiceCandidate {
  name: string;
  lang: string;
  voiceURI?: string;
  identifier?: string;
  localService?: boolean;
}

export interface SelectBestChineseVoiceOptions {
  requireLocalVoiceOnly?: boolean;
}

export interface WebTtsUtteranceLike {
  lang: string;
  rate: number;
  pitch: number;
  voice?: unknown;
  onend: (() => void) | null;
  onerror: ((event?: unknown) => void) | null;
}

export interface WebTtsSynthesisLike {
  cancel(): void;
  speak(utterance: WebTtsUtteranceLike): void;
  getVoices?: () => readonly TtsVoiceCandidate[];
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  onvoiceschanged?: (() => void) | null;
}

export interface NativeTtsSpeechModuleLike {
  speak(
    text: string,
    options?: {
      language?: string;
      rate?: number;
      pitch?: number;
      voice?: string;
      onDone?: () => void;
      onStopped?: () => void;
      onError?: (err?: unknown) => void;
    }
  ): void;
  stop(): Promise<void> | void;
  getAvailableVoicesAsync?: () => Promise<
    readonly {
      identifier?: string;
      name: string;
      language?: string;
      lang?: string;
      localService?: boolean;
    }[]
  >;
}

export interface SpeakCleanChunkedOptions {
  language?: string;
  rate?: number;
  pitch?: number;
  voiceId?: string | null;
  requireLocalVoiceOnly?: boolean;
  respectAutoSpeak?: boolean;
  skipSanitize?: boolean;
  maxChunkLen?: number;
  synth?: WebTtsSynthesisLike | null;
  UtteranceCtor?: (new (text: string) => WebTtsUtteranceLike) | null;
  nativeSpeech?: NativeTtsSpeechModuleLike | null;
  onEnded?: () => void;
  onError?: (err: Error) => void;
}

declare const require: undefined | ((moduleName: string) => unknown);

const MIN_TTS_RATE = 0.75;
const MAX_TTS_RATE = 1.6;
const DEFAULT_MAX_CHUNK_LEN = 110;
const MIN_SHORT_CHUNK_LEN = 10;
const VOICES_CHANGED_TIMEOUT_MS = 300;

export const LOCAL_TTS_PREVIEW_SAMPLE_TEXT =
  '你好，我是晴语口语搭档。现在正在试听本地语音效果，听起来自然清晰吗？';

const runtimeSpeechPreferences: RuntimeSpeechPreferences = {
  localTtsVoiceId: null,
  ttsRate: 1.0,
  autoSpeakReplies: true,
};

let speechRunToken = 0;
let activeCancelHandler: (() => void) | null = null;

function clampTtsRate(rate: number): number {
  if (typeof rate !== 'number' || !Number.isFinite(rate)) {
    return 1.0;
  }
  return Math.min(MAX_TTS_RATE, Math.max(MIN_TTS_RATE, rate));
}

export function getRuntimeSpeechPreferences(): RuntimeSpeechPreferences {
  return { ...runtimeSpeechPreferences };
}

export function setRuntimeSpeechPreferences(
  partial: Partial<RuntimeSpeechPreferences>
): RuntimeSpeechPreferences {
  if (partial.localTtsVoiceId !== undefined) {
    const trimmed =
      typeof partial.localTtsVoiceId === 'string'
        ? partial.localTtsVoiceId.trim()
        : '';
    runtimeSpeechPreferences.localTtsVoiceId = trimmed.length > 0 ? trimmed : null;
  }

  if (
    typeof partial.ttsRate === 'number' &&
    Number.isFinite(partial.ttsRate)
  ) {
    runtimeSpeechPreferences.ttsRate = clampTtsRate(partial.ttsRate);
  }

  if (typeof partial.autoSpeakReplies === 'boolean') {
    runtimeSpeechPreferences.autoSpeakReplies = partial.autoSpeakReplies;
  }

  return getRuntimeSpeechPreferences();
}

// ---------------------------------------------------------------------------
// 1. 口语朗读文本清洗
// ---------------------------------------------------------------------------

const METADATA_LINE_PATTERN =
  /^[ \t]*(?:📖\s*关联知识\s*[:：]|📚\s*当前演练\s*[:：]|ℹ️?\s*当前范围内|\[本轮知识库参考依据)/;

const HORIZONTAL_RULE_LINE_PATTERN =
  /^[ \t]*[-=_*~─━—–]{3,}[ \t]*$/;

const INLINE_SEPARATOR_PATTERN = /[-=_─━—–]{3,}/g;

// 常见 UI 装饰符号 + Unicode pictograph / emoji 序列（不误伤中文间隔号 `·`）
const EMOJI_AND_DECORATION_PATTERN =
  /(?:\p{Extended_Pictographic}(?:\uFE0E|\uFE0F|\u200D\p{Extended_Pictographic})*)|[\uFE0E\uFE0F\u200D\u20E3]|[›‹▾▸▴◂•▪▫◦◆◇★☆✓✔✕✖✗✘➜➔➝➤▶▷◀◁ℹ⚠]/gu;

/**
 * 将包含元数据标签、Emoji、Markdown、说明括注的回复文本清洗为顺口自然的口语朗读文本。
 */
export function sanitizeTextForSpeech(rawText: string): string {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return '';
  }

  // 1) 统一换行符，优先剔除独立的 [本轮知识库参考依据...] 块（支持单行与多行）
  let text = rawText.replace(/\r\n?/g, '\n');
  text = text.replace(/^[ \t]*\[本轮知识库参考依据[\s\S]*?\][ \t]*(?:\n|$)/gm, '');

  // 2) 按行过滤元数据整行、Markdown 代码围栏与分隔线
  const keptLines: string[] = [];
  for (const rawLine of text.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (METADATA_LINE_PATTERN.test(trimmed)) continue;
    if (HORIZONTAL_RULE_LINE_PATTERN.test(trimmed)) continue;
    if (/^```/.test(trimmed)) continue;
    keptLines.push(rawLine);
  }
  text = keptLines.join('\n');

  // 3) 保留 [教练提示：...] 内的点评正文，仅剥离外层标记
  text = text.replace(/[\[【]\s*教练提示\s*[:：]\s*([\s\S]*?)\s*[\]】]/g, '$1');

  // 4) 将「示范说法（练习编写，非原书引文）：」「练习示范（非原书引文）：」自然转为「可以这样说：」
  text = text.replace(
    /(?:示范说法|练习示范)\s*[（(][^）)\n]*(?:练习编写|非原书引文)[^）)\n]*[）)]\s*[:：]?/g,
    '可以这样说：'
  );

  // 5) 剥离行首角色标签（扮演：xxx）与残留的不该念出的说明括注
  text = text.replace(/^[ \t]*[（(]\s*扮演\s*[:：][^）)\n]*[）)]\s*/gm, '');
  text = text.replace(
    /[（(]\s*(?:练习编写\s*[，,]?\s*)?非原书引文\s*[）)]/g,
    ''
  );

  // 6) 清洗 Markdown 标记（链接、行内代码、加粗、斜体、删除线、标题、引用、无序列表）
  text = text.replace(/\[([^\]]+)\]\([^)\n]+\)/g, '$1');
  text = text.replace(/`([^`\n]+)`/g, '$1');
  text = text.replace(/^[ \t]*#{1,6}[ \t]+/gm, '');
  text = text.replace(/^[ \t]*>[ \t]?/gm, '');
  text = text.replace(/^[ \t]*[-*•▪▫◦][ \t]+/gm, '');
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, '$1');
  text = text.replace(/__([^_\n]+?)__/g, '$1');
  text = text.replace(/\*([^*\n]+?)\*/g, '$1');
  text = text.replace(/~~([^~\n]+?)~~/g, '$1');

  // 7) 清除 Emoji、装饰符与行内连续分隔符
  text = text.replace(INLINE_SEPARATOR_PATTERN, ' ');
  text = text.replace(EMOJI_AND_DECORATION_PATTERN, '');

  // 8) 合并多余空白与空行
  const normalizedLines = text
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .filter((line) => line.length > 0 && !HORIZONTAL_RULE_LINE_PATTERN.test(line));

  return normalizedLines.join('\n').trim();
}

// ---------------------------------------------------------------------------
// 2. 按句流式切分
// ---------------------------------------------------------------------------

function splitLongSentenceByClauses(sentence: string, maxLen: number): string[] {
  if (sentence.length <= maxLen) {
    return [sentence];
  }

  // 先按中英文逗号/顿号/冒号切分，保留标点在子句末尾
  const clauseRegex = /[^，,、：:]+(?:[，,、：:]+[”’」』）)]*)?/g;
  const rawClauses = (sentence.match(clauseRegex) ?? [sentence])
    .map((c) => c.trim())
    .filter((c) => c.length > 0);

  const pieces: string[] = [];
  for (const clause of rawClauses) {
    if (clause.length <= maxLen) {
      pieces.push(clause);
      continue;
    }
    // 单个子句仍超过上限（例如无标点长串），按上限硬切兜底
    for (let offset = 0; offset < clause.length; offset += maxLen) {
      const slice = clause.slice(offset, offset + maxLen).trim();
      if (slice.length > 0) {
        pieces.push(slice);
      }
    }
  }

  // 贪心组合短子句，确保不超 maxLen 且不过碎
  const grouped: string[] = [];
  let buffer = '';
  for (const piece of pieces) {
    if (!buffer) {
      buffer = piece;
      continue;
    }
    if (buffer.length + piece.length <= maxLen) {
      buffer += piece;
    } else {
      grouped.push(buffer);
      buffer = piece;
    }
  }
  if (buffer) {
    grouped.push(buffer);
  }
  return grouped;
}

/**
 * 将清洗后的文本按句切分用于流式播报：
 * - 按 `[。！？!?；;\n]+` 切分，保留句末标点给 TTS 停顿语调；
 * - 超长单句（> maxChunkLen）按逗号/顿号二次切分；
 * - 合并过短碎句（< 10 字）避免机械卡顿。
 */
export function splitTextForChunkedSpeech(
  cleanedText: string,
  maxChunkLen = DEFAULT_MAX_CHUNK_LEN
): string[] {
  if (typeof cleanedText !== 'string' || cleanedText.trim().length === 0) {
    return [];
  }

  const limit =
    typeof maxChunkLen === 'number' &&
    Number.isFinite(maxChunkLen) &&
    maxChunkLen >= 4
      ? Math.floor(maxChunkLen)
      : DEFAULT_MAX_CHUNK_LEN;

  const sentenceRegex = /[^。！？!?；;]+(?:[。！？!?；;]+(?:[”’」』）)]+)?)?/g;
  const splitSegments: string[] = [];

  for (const line of cleanedText.replace(/\r\n?/g, '\n').split('\n')) {
    const trimmedLine = line.trim();
    if (!trimmedLine) continue;

    const matched = trimmedLine.match(sentenceRegex) ?? [trimmedLine];
    for (const rawSentence of matched) {
      const sentence = rawSentence.trim();
      if (!sentence) continue;
      if (sentence.length > limit) {
        splitSegments.push(...splitLongSentenceByClauses(sentence, limit));
      } else {
        splitSegments.push(sentence);
      }
    }
  }

  if (splitSegments.length === 0) {
    return [];
  }

  const shortThreshold = Math.min(MIN_SHORT_CHUNK_LEN, limit);
  const merged: string[] = [];
  let pendingShort = '';

  for (const seg of splitSegments) {
    const candidate = pendingShort ? `${pendingShort}${seg}` : seg;
    if (candidate.length < shortThreshold) {
      pendingShort = candidate;
      continue;
    }

    if (pendingShort && candidate.length > limit) {
      if (
        merged.length > 0 &&
        merged[merged.length - 1]!.length + pendingShort.length <= limit
      ) {
        merged[merged.length - 1] = `${merged[merged.length - 1]}${pendingShort}`;
      } else {
        merged.push(pendingShort);
      }
      merged.push(seg);
      pendingShort = '';
      continue;
    }

    merged.push(candidate);
    pendingShort = '';
  }

  if (pendingShort) {
    if (
      merged.length > 0 &&
      merged[merged.length - 1]!.length + pendingShort.length <= limit
    ) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}${pendingShort}`;
    } else {
      merged.push(pendingShort);
    }
  }

  return merged;
}

// ---------------------------------------------------------------------------
// 3. 中文神经语音打分与优选
// ---------------------------------------------------------------------------

const NEURAL_NATURAL_VOICE_PATTERN =
  /xiaoxiao|yunxi|xiaoyi|yunjian|yunyang|xiaochen|natural|neural/i;

const PREMIUM_CHINESE_VOICE_PATTERN =
  /tingting|ting-ting|meijia|sinji|enhanced|premium|siri|google\s*普通话|google\s*国语|google\s*國語/i;

const LOW_QUALITY_VOICE_PATTERN = /espeak|compact|robot|(?:^|[\s_.-])(?:pico|flite|ekho)(?:[\s_.-]|$)/i;
const REMOTE_VOICE_PATTERN = /network|online|(?:^|[\s_.-])remote(?:[\s_.-]|$)/i;

function voiceTag(voice: TtsVoiceCandidate): string {
  return [voice.name, voice.voiceURI, voice.identifier].filter(Boolean).join(' ');
}

function usableChineseVoice(voice: TtsVoiceCandidate, offline: boolean): boolean {
  if (!voice || !isChineseVoice(voice)) return false;
  const tag = voiceTag(voice);
  if (LOW_QUALITY_VOICE_PATTERN.test(tag)) return false;
  return !offline || (voice.localService === true && !REMOTE_VOICE_PATTERN.test(tag));
}

export function localVoiceTitle(voice: LocalTtsVoiceOption, index: number): string {
  const name = voice.name.replace(/ - Chinese.*/i, '').trim();
  if (/^(?:zh|cmn|yue)[_-]|^com[.]|^android[.]/i.test(name) || name.length > 35 || !name) {
    const lang = /zh[-_]hk|yue/i.test(voice.lang) ? '粤语' :
      /zh[-_]tw/i.test(voice.lang) ? '台湾国语' : '普通话';
    return lang + ' · ' + String(index).padStart(2, '0');
  }
  return name;
}

const CHINESE_LANG_PATTERN = /^(?:zh|cmn|yue|wuu)(?:[-_]|$)/i;
const ZH_CN_LANG_PATTERN = /^(?:zh[-_]cn|cmn[-_](?:hans|cn))(?:[-_]|$)/i;
const CHINESE_NAME_HINT_PATTERN =
  /chinese|mandarin|cantonese|普通话|国语|國語|中文|粤语|粵語/i;

function isChineseVoice(voice: {
  name: string;
  lang: string;
  voiceURI?: string;
}): boolean {
  const lang = (voice.lang ?? '').trim();
  if (CHINESE_LANG_PATTERN.test(lang)) {
    return true;
  }
  const combined = `${voice.name ?? ''} ${voice.voiceURI ?? ''}`;
  return CHINESE_NAME_HINT_PATTERN.test(combined);
}

function isNeuralOrNaturalVoice(voice: {
  name: string;
  voiceURI?: string;
}): boolean {
  const combined = `${voice.name ?? ''} ${voice.voiceURI ?? ''}`;
  return NEURAL_NATURAL_VOICE_PATTERN.test(combined);
}

/**
 * 对 TTS 语音项进行中文自然度打分：
 * - 非中文返回 -1000（过滤掉）；
 * - 神经/自然语音（Xiaoxiao/Yunxi/Natural/Neural 等）+100；
 * - 系统优质中文（Tingting/Meijia/Sinji/Enhanced/Premium/Siri/Google 普通话/国语）+70；
 * - zh-CN / zh_CN +40，其余中文 +15；
 * - 压低 eSpeak / compact（-30）。
 */
export function scoreChineseTtsVoice(voice: {
  name: string;
  lang: string;
  voiceURI?: string;
}): number {
  if (!isChineseVoice(voice)) {
    return -1000;
  }

  const lang = (voice.lang ?? '').trim();
  const combined = `${voice.name ?? ''} ${voice.voiceURI ?? ''}`;
  let score = 0;

  if (NEURAL_NATURAL_VOICE_PATTERN.test(combined)) {
    score += 100;
  } else if (PREMIUM_CHINESE_VOICE_PATTERN.test(combined)) {
    score += 70;
  }

  if (ZH_CN_LANG_PATTERN.test(lang)) {
    score += 40;
  } else {
    score += 15;
  }

  if (LOW_QUALITY_VOICE_PATTERN.test(combined)) {
    score -= 30;
  }

  return score;
}

export function listRankedChineseVoices<T extends TtsVoiceCandidate>(
  voices: readonly T[]
): Array<{ voice: T; score: number }> {
  if (!Array.isArray(voices) || voices.length === 0) {
    return [];
  }

  const ranked: Array<{ voice: T; score: number; index: number }> = [];
  for (let i = 0; i < voices.length; i += 1) {
    const voice = voices[i];
    if (!voice || !usableChineseVoice(voice, false)) continue;
    const score = scoreChineseTtsVoice(voice);
    if (score <= -1000) continue;
    ranked.push({ voice, score, index: i });
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.index - b.index;
  });

  return ranked.map(({ voice, score }) => ({ voice, score }));
}

export function hasLocalOnlyChineseVoice(
  voices: readonly TtsVoiceCandidate[]
): boolean {
  if (!Array.isArray(voices) || voices.length === 0) {
    return false;
  }
  return voices.some(voice => usableChineseVoice(voice, true));
}

export function selectBestChineseVoice<T extends TtsVoiceCandidate>(
  voices: readonly T[],
  preferredVoiceId?: string | null,
  options?: SelectBestChineseVoiceOptions
): T | null {
  if (!Array.isArray(voices) || voices.length === 0) {
    return null;
  }

  const requireLocalVoiceOnly = options?.requireLocalVoiceOnly === true;
  const candidatePool = voices.filter(voice => usableChineseVoice(voice, requireLocalVoiceOnly));

  if (candidatePool.length === 0) {
    return null;
  }

  const pref = preferredVoiceId?.trim();
  if (pref) {
    const exactMatch = candidatePool.find(
      (v) =>
        v &&
        (v.voiceURI === pref || v.name === pref || v.identifier === pref)
    );
    if (exactMatch) {
      return exactMatch;
    }
  }

  const ranked = listRankedChineseVoices(candidatePool);
  return ranked[0]?.voice ?? null;
}

// ---------------------------------------------------------------------------
// 4. 跨平台环境探测与可用中文语音枚举
// ---------------------------------------------------------------------------

function resolveGlobalWebSpeech(): {
  synth: WebTtsSynthesisLike | null;
  UtteranceCtor: (new (text: string) => WebTtsUtteranceLike) | null;
} {
  const g = globalThis as unknown as {
    window?: {
      speechSynthesis?: WebTtsSynthesisLike;
      SpeechSynthesisUtterance?: new (text: string) => WebTtsUtteranceLike;
    };
    speechSynthesis?: WebTtsSynthesisLike;
    SpeechSynthesisUtterance?: new (text: string) => WebTtsUtteranceLike;
  };

  const synth = g.window?.speechSynthesis ?? g.speechSynthesis ?? null;
  const UtteranceCtor =
    g.window?.SpeechSynthesisUtterance ?? g.SpeechSynthesisUtterance ?? null;

  return {
    synth:
      synth &&
      typeof synth.speak === 'function' &&
      typeof synth.cancel === 'function'
        ? synth
        : null,
    UtteranceCtor: typeof UtteranceCtor === 'function' ? UtteranceCtor : null,
  };
}

function tryLoadNativeExpoSpeech(): NativeTtsSpeechModuleLike | null {
  try {
    if (typeof require === 'function') {
      // 静态字符串字面量，严格满足 Metro bundler 静态分析要求
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-speech') as NativeTtsSpeechModuleLike;
      if (
        mod &&
        typeof mod.speak === 'function' &&
        typeof mod.stop === 'function'
      ) {
        return mod;
      }
    }
  } catch {
    // 非原生环境或测试环境安全降级
  }
  return null;
}

async function readWebVoicesWithFallback(
  synth: WebTtsSynthesisLike
): Promise<readonly TtsVoiceCandidate[]> {
  if (typeof synth.getVoices !== 'function') {
    return [];
  }

  try {
    const initial = synth.getVoices() ?? [];
    if (initial.length > 0) {
      return initial;
    }
  } catch {
    return [];
  }

  // 部分 Chromium/Safari 首次调用 getVoices() 为空，等待 voiceschanged 最多 300ms
  return new Promise<readonly TtsVoiceCandidate[]>((resolve) => {
    let finished = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const prevHandler = synth.onvoiceschanged ?? null;

    const finish = () => {
      if (finished) return;
      finished = true;
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      try {
        synth.removeEventListener?.('voiceschanged', onVoicesChanged);
      } catch {
        // ignore
      }
      try {
        if (synth.onvoiceschanged === onVoicesChanged) {
          synth.onvoiceschanged = prevHandler;
        }
      } catch {
        // ignore
      }
      try {
        resolve(synth.getVoices?.() ?? []);
      } catch {
        resolve([]);
      }
    };

    const onVoicesChanged = () => {
      try {
        prevHandler?.();
      } catch {
        // ignore
      }
      finish();
    };

    try {
      if (typeof synth.addEventListener === 'function') {
        synth.addEventListener('voiceschanged', onVoicesChanged);
      } else {
        synth.onvoiceschanged = onVoicesChanged;
      }
    } catch {
      // ignore listener registration failure
    }

    timerId = setTimeout(finish, VOICES_CHANGED_TIMEOUT_MS);
  });
}

export async function hasLocalReaderVoice(): Promise<boolean> {
  const pcm = loadLivePcm();
  if (pcm?.localVoiceIds) return (await pcm.localVoiceIds()).length > 0;
  const installed = await listAvailableChineseTtsVoices();
  return installed.some(option => option.localService);
}

export async function listAvailableChineseTtsVoices(): Promise<
  LocalTtsVoiceOption[]
> {
  const { synth } = resolveGlobalWebSpeech();
  if (synth && typeof synth.getVoices === 'function') {
    const rawVoices = await readWebVoicesWithFallback(synth);
    const ranked = listRankedChineseVoices(rawVoices);
    const seenIds = new Set<string>();
    const options: LocalTtsVoiceOption[] = [];

    for (const { voice, score } of ranked) {
      const id = (voice.voiceURI || voice.name || '').trim();
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      options.push({
        id,
        name: voice.name || id,
        lang: voice.lang || 'zh-CN',
        score,
        isNeuralOrNatural: isNeuralOrNaturalVoice(voice),
        localService: usableChineseVoice(voice, true),
        platform: 'web',
      });
    }
    return options;
  }

  const nativeSpeech = tryLoadNativeExpoSpeech();
  if (nativeSpeech && typeof nativeSpeech.getAvailableVoicesAsync === 'function') {
    try {
      const rawNativeVoices = (await nativeSpeech.getAvailableVoicesAsync()) ?? [];
      const verified = new Set(await loadLivePcm()?.localVoiceIds?.().catch(() => []));
      const normalized: TtsVoiceCandidate[] = rawNativeVoices.map((v) => ({
        name: v.name || v.identifier || '',
        lang: v.language || v.lang || '',
        voiceURI: v.identifier || v.name || '',
        identifier: v.identifier,
        localService: verified.has(v.identifier ?? ''),
      }));
      const ranked = listRankedChineseVoices(normalized);
      const seenIds = new Set<string>();
      const options: LocalTtsVoiceOption[] = [];

      for (const { voice, score } of ranked) {
        const id = (voice.identifier || voice.voiceURI || voice.name || '').trim();
        if (!id || seenIds.has(id)) continue;
        seenIds.add(id);
        options.push({
          id,
          name: voice.name || id,
          lang: voice.lang || 'zh-CN',
          score,
          isNeuralOrNatural: isNeuralOrNaturalVoice(voice),
          localService: usableChineseVoice(voice, true),
          platform: 'native',
        });
      }
      return options;
    } catch {
      return [];
    }
  }

  return [];
}

// ---------------------------------------------------------------------------
// 5. 按句流式播报与零延迟打断
// ---------------------------------------------------------------------------

/**
 * 零延迟打断当前所有进行中及排队的口语播报。
 */
export function stopCleanSpeech(): void {
  speechRunToken += 1;

  const cancel = activeCancelHandler;
  activeCancelHandler = null;
  if (cancel) {
    try {
      cancel();
    } catch {
      // ignore cancel error
    }
  }

  const { synth } = resolveGlobalWebSpeech();
  if (synth) {
    try {
      synth.cancel();
    } catch {
      // ignore cancel error
    }
  }

  const nativeSpeech = tryLoadNativeExpoSpeech();
  if (nativeSpeech) {
    try {
      void Promise.resolve(nativeSpeech.stop()).catch(() => undefined);
    } catch {
      // ignore cancel error
    }
  }
}

/**
 * 清洗文本并按句流式朗读（首句即刻开念，无须等待整段拼接）。
 */
export function speakCleanChunkedText(
  rawText: string,
  options?: SpeakCleanChunkedOptions
): void {
  if (
    options?.respectAutoSpeak === true &&
    !runtimeSpeechPreferences.autoSpeakReplies
  ) {
    options?.onEnded?.();
    return;
  }

  const prepared = options?.skipSanitize
    ? (typeof rawText === 'string' ? rawText.trim() : '')
    : sanitizeTextForSpeech(rawText);

  const chunks = splitTextForChunkedSpeech(prepared, options?.maxChunkLen);
  if (chunks.length === 0) {
    options?.onEnded?.();
    return;
  }

  // 递增 token 并中断上一轮播报
  speechRunToken += 1;
  const myToken = speechRunToken;
  const prevCancel = activeCancelHandler;
  activeCancelHandler = null;
  if (prevCancel) {
    try {
      prevCancel();
    } catch {
      // ignore
    }
  }

  const language = options?.language?.trim() || 'zh-CN';
  const rate = clampTtsRate(options?.rate ?? runtimeSpeechPreferences.ttsRate);
  const pitch = options?.pitch ?? 1.0;
  const preferredVoiceId =
    options?.voiceId !== undefined
      ? options.voiceId
      : runtimeSpeechPreferences.localTtsVoiceId;

  const globalWeb = resolveGlobalWebSpeech();
  const synth =
    options?.synth !== undefined ? options.synth : globalWeb.synth;
  const UtteranceCtor =
    options?.UtteranceCtor !== undefined
      ? options.UtteranceCtor
      : globalWeb.UtteranceCtor;

  if (synth && UtteranceCtor) {
    activeCancelHandler = () => {
      try {
        synth.cancel();
      } catch {
        // ignore
      }
    };

    try {
      synth.cancel();
    } catch {
      // ignore initial cancel error
    }

    const requireLocalVoiceOnly = options?.requireLocalVoiceOnly === true;
    let selectedVoice: TtsVoiceCandidate | null = null;
    let syncVoicesCount = 0;
    if (typeof synth.getVoices === 'function') {
      try {
        const availableVoices = synth.getVoices() ?? [];
        syncVoicesCount = availableVoices.length;
        selectedVoice = selectBestChineseVoice(
          availableVoices,
          preferredVoiceId,
          { requireLocalVoiceOnly }
        );
      } catch {
        selectedVoice = null;
      }
    }

    const speakWebChunk = (index: number): void => {
      if (myToken !== speechRunToken) {
        return;
      }
      if (index >= chunks.length) {
        if (myToken === speechRunToken) {
          activeCancelHandler = null;
          options?.onEnded?.();
        }
        return;
      }

      const chunkText = chunks[index]!;
      let settled = false;

      try {
        const utterance = new UtteranceCtor(chunkText);
        utterance.lang = language;
        utterance.rate = rate;
        utterance.pitch = pitch;
        if (selectedVoice) {
          try {
            utterance.voice = selectedVoice;
          } catch {
            if (requireLocalVoiceOnly) throw new Error(LOCAL_VOICE_MISSING);
          }
        }
        utterance.onend = () => {
          if (settled || myToken !== speechRunToken) {
            return;
          }
          settled = true;
          speakWebChunk(index + 1);
        };
        utterance.onerror = (event) => {
          if (settled || myToken !== speechRunToken) {
            return;
          }
          settled = true;
          const errCode =
            event &&
            typeof event === 'object' &&
            'error' in event &&
            typeof (event as { error?: unknown }).error === 'string'
              ? (event as { error: string }).error.toLowerCase()
              : '';
          if (errCode === 'canceled' || errCode === 'interrupted') {
            return;
          }
          if (myToken === speechRunToken) {
            activeCancelHandler = null;
          }
          options?.onError?.(new Error('浏览器语音播报失败。'));
        };
        synth.speak(utterance);
      } catch (err) {
        if (myToken === speechRunToken) {
          activeCancelHandler = null;
        }
        options?.onError?.(
          err instanceof Error ? err : new Error('浏览器语音播报不可用。')
        );
      }
    };

    if (requireLocalVoiceOnly && !selectedVoice) {
      const webLocalVoiceMissingMessage =
        typeof synth.getVoices === 'function'
          ? '当前内容已开启仅本机保护，未检测到可用的本机离线中文语音包，已改为仅显示文字（可在系统语音设置安装本机离线声线）。'
          : LOCAL_VOICE_MISSING;
      if (typeof synth.getVoices === 'function' && syncVoicesCount === 0) {
        void readWebVoicesWithFallback(synth)
          .then((asyncVoices) => {
            if (myToken !== speechRunToken) return;
            selectedVoice = selectBestChineseVoice(asyncVoices, preferredVoiceId, {
              requireLocalVoiceOnly: true,
            });
            if (!selectedVoice) {
              activeCancelHandler = null;
              options?.onError?.(new Error(webLocalVoiceMissingMessage));
              return;
            }
            speakWebChunk(0);
          })
          .catch(() => {
            if (myToken !== speechRunToken) return;
            activeCancelHandler = null;
            options?.onError?.(new Error(webLocalVoiceMissingMessage));
          });
        return;
      }
      if (myToken === speechRunToken) {
        activeCancelHandler = null;
      }
      options?.onError?.(new Error(webLocalVoiceMissingMessage));
      return;
    }

    speakWebChunk(0);
    return;
  }

  const local = loadLivePcm();
  if (options?.requireLocalVoiceOnly && local?.readLocal) {
    let id = '';
    activeCancelHandler = () => { if (id) local.stopLocalReading?.(id); };
    void (async () => {
      for (const [index, chunk] of chunks.entries()) {
        if (myToken !== speechRunToken) return;
        id = `device-${myToken}-${index}`;
        const status = await local.readLocal!(id, chunk, preferredVoiceId ?? '', rate);
        if (status === 'cancelled') {
          if (myToken === speechRunToken) activeCancelHandler = null;
          return;
        }
        if (status !== 'done') throw new Error(LOCAL_VOICE_MISSING);
      }
      if (myToken !== speechRunToken) return;
      activeCancelHandler = null;
      options.onEnded?.();
    })().catch(() => {
      if (myToken !== speechRunToken) return;
      activeCancelHandler = null;
      options.onError?.(new Error(LOCAL_VOICE_MISSING));
    });
    return;
  }

  const nativeSpeech =
    options?.nativeSpeech !== undefined
      ? options.nativeSpeech
      : tryLoadNativeExpoSpeech();

  if (nativeSpeech) {
    activeCancelHandler = () => {
      try {
        void Promise.resolve(nativeSpeech.stop()).catch(() => undefined);
      } catch {
        // ignore
      }
    };

    try {
      void Promise.resolve(nativeSpeech.stop()).catch(() => undefined);
    } catch {
      // ignore initial stop failure
    }

    let chosenVoice = preferredVoiceId;
    const speakNativeChunk = (index: number): void => {
      if (myToken !== speechRunToken) {
        return;
      }
      if (index >= chunks.length) {
        if (myToken === speechRunToken) {
          activeCancelHandler = null;
          options?.onEnded?.();
        }
        return;
      }

      const chunkText = chunks[index]!;
      let settled = false;

      try {
        const nativeSpeakOptions: {
          language?: string;
          rate?: number;
          pitch?: number;
          voice?: string;
          onDone?: () => void;
          onStopped?: () => void;
          onError?: (err?: unknown) => void;
        } = {
          language,
          rate,
          pitch,
          onDone: () => {
            if (settled || myToken !== speechRunToken) {
              return;
            }
            settled = true;
            speakNativeChunk(index + 1);
          },
          onStopped: () => {
            if (settled || myToken !== speechRunToken) return;
            settled = true;
            activeCancelHandler = null;
            options?.onError?.(new Error('朗读已被系统中断，请点击继续。'));
          },
          onError: () => {
            if (settled || myToken !== speechRunToken) {
              return;
            }
            settled = true;
            if (myToken === speechRunToken) {
              activeCancelHandler = null;
            }
            options?.onError?.(new Error('原生教练语音播报失败。'));
          },
        };

        if (chosenVoice) nativeSpeakOptions.voice = chosenVoice;

        nativeSpeech.speak(chunkText, nativeSpeakOptions);
      } catch (err) {
        if (myToken === speechRunToken) {
          activeCancelHandler = null;
        }
        options?.onError?.(
          err instanceof Error ? err : new Error('原生语音播报不可用。')
        );
      }
    };

    if (options?.requireLocalVoiceOnly) {
      void (async () => {
        const installed = await local?.localVoiceIds?.();
        if (myToken !== speechRunToken) return;
        if (!installed?.length) throw new Error(LOCAL_VOICE_MISSING);
        chosenVoice = installed.find((v) => v === preferredVoiceId) ?? installed[0]!;
        speakNativeChunk(0);
      })().catch(() => {
        if (myToken !== speechRunToken) return;
        activeCancelHandler = null;
        options.onError?.(new Error(LOCAL_VOICE_MISSING));
      });
    } else {
      speakNativeChunk(0);
    }
    return;
  }

  options?.onError?.(new Error(LOCAL_VOICE_MISSING));
}

/**
 * 设置页「试听一句」：始终不受 `autoSpeakReplies: false` 静音开关拦截。
 */
export function previewLocalTtsSample(
  options?: Omit<SpeakCleanChunkedOptions, 'respectAutoSpeak'>
): void {
  speakCleanChunkedText(LOCAL_TTS_PREVIEW_SAMPLE_TEXT, {
    ...options,
    respectAutoSpeak: false,
  });
}
