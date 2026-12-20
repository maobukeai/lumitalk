/**
 * 晴语（LumiTalk）v4.0 跨平台 AI 听书连续朗读引擎
 *
 * 严格遵守 Metro 打包规则：
 * - 绝不使用动态 `require(variable)`；
 * - 原生端通过静态 `try { require('expo-speech') } catch {}` 按需加载；
 * - Web 端优先使用 `window.speechSynthesis` / `globalThis.speechSynthesis`；
 * - 严格防重入（单调递增 `runToken`）、支持暂停/继续/倍速/定时关闭/播完本章即停与卸载清理；
 * - 无 TTS 能力环境优雅降级提示，绝不抛出未捕获异常。
 */

import {
  getRuntimeSpeechPreferences,
  speakCleanChunkedText,
  stopCleanSpeech,
  LOCAL_VOICE_MISSING,
  sanitizeTextForSpeech,
  selectBestChineseVoice,
  type TtsVoiceCandidate,
} from './ttsEngine';

export type BookReaderTtsState = 'idle' | 'playing' | 'paused';
export const BOOK_RATES = [0.8, 0.85, 1, 1.15, 1.25, 1.3, 1.5] as const;
export type BookReaderTtsRate = (typeof BOOK_RATES)[number];
export type BookReaderSleepTimerSetting = number | null | 'chapter_end';

export interface BookReaderTtsStartOptions {
  startIndex?: number;
  rate?: number;
  language?: string;
  requireLocalVoiceOnly?: boolean;
  onParagraphChange?: (idx: number) => void;
  onStateChange?: (state: BookReaderTtsState) => void;
  onComplete?: () => void;
  onError?: (msg: string) => void;
}

export interface BookReaderTtsSnapshot {
  state: BookReaderTtsState;
  currentIndex: number;
  totalParagraphs: number;
  rate: BookReaderTtsRate;
  sleepTimerMode: BookReaderSleepTimerSetting;
  sleepRemainingSec: number | null;
  isSupported: boolean;
}

export interface BookReaderTtsSpeakCallbacks {
  language: string;
  rate: number;
  requireLocalVoiceOnly?: boolean;
  onDone: () => void;
  onError: (msg: string) => void;
}

export interface BookReaderTtsBackend {
  isAvailable(): boolean;
  speak(text: string, callbacks: BookReaderTtsSpeakCallbacks): void;
  stop(): void;
}

export interface BookReaderTtsControllerDeps {
  backend?: BookReaderTtsBackend;
}

export interface BookReaderTtsController {
  startParagraphs(
    paragraphs: readonly string[],
    options?: BookReaderTtsStartOptions
  ): void;
  pause(): void;
  resume(): void;
  stop(): void;
  setRate(rate: BookReaderTtsRate): void;
  setSleepTimer(minutes: BookReaderSleepTimerSetting): void;
  getSnapshot(): BookReaderTtsSnapshot;
  dispose(): void;
}

interface ExpoSpeechLike {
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
}

interface WebUtteranceLike {
  lang: string;
  rate: number;
  pitch: number;
  voice?: unknown;
  onend: (() => void) | null;
  onerror: ((event?: { error?: string }) => void) | null;
}

interface WebSpeechSynthesisLike {
  cancel(): void;
  speak(utterance: WebUtteranceLike): void;
  getVoices?: () => readonly TtsVoiceCandidate[];
}

const SUPPORTED_RATES: readonly BookReaderTtsRate[] = BOOK_RATES;
const UNSUPPORTED_TTS_MESSAGE =
  '当前设备或浏览器暂不支持系统语音朗读（TTS），请使用现代浏览器或移动端 App 体验 AI 听书。';

function normalizeRate(rawRate?: number): BookReaderTtsRate {
  if (typeof rawRate !== 'number' || !Number.isFinite(rawRate)) {
    return 1;
  }
  let closest: BookReaderTtsRate = 1;
  let minDiff = Infinity;
  for (const candidate of SUPPORTED_RATES) {
    const diff = Math.abs(candidate - rawRate);
    if (diff < minDiff) {
      minDiff = diff;
      closest = candidate;
    }
  }
  return closest;
}

function tryLoadExpoSpeech(): ExpoSpeechLike | null {
  try {
    if (typeof require === 'function') {
      // 静态字符串字面量，严格满足 Metro bundler 静态分析要求
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-speech') as ExpoSpeechLike;
      if (
        mod &&
        typeof mod.speak === 'function' &&
        typeof mod.stop === 'function'
      ) {
        return mod;
      }
    }
  } catch {
    // 非原生环境或未安装 expo-speech 时静默降级
  }
  return null;
}

function getWebSpeechContext(): {
  synthesis: WebSpeechSynthesisLike;
  UtteranceCtor: new (text: string) => WebUtteranceLike;
} | null {
  const g = globalThis as unknown as {
    window?: {
      speechSynthesis?: WebSpeechSynthesisLike;
      SpeechSynthesisUtterance?: new (text: string) => WebUtteranceLike;
    };
    speechSynthesis?: WebSpeechSynthesisLike;
    SpeechSynthesisUtterance?: new (text: string) => WebUtteranceLike;
  };

  const synthesis = g.window?.speechSynthesis ?? g.speechSynthesis;
  const UtteranceCtor =
    g.window?.SpeechSynthesisUtterance ?? g.SpeechSynthesisUtterance;

  if (
    synthesis &&
    typeof synthesis.speak === 'function' &&
    typeof synthesis.cancel === 'function' &&
    typeof UtteranceCtor === 'function'
  ) {
    return { synthesis, UtteranceCtor };
  }
  return null;
}

function createDefaultTtsBackend(): BookReaderTtsBackend {
  return {
    isAvailable(): boolean {
      return getWebSpeechContext() !== null || tryLoadExpoSpeech() !== null;
    },

    speak(text: string, callbacks: BookReaderTtsSpeakCallbacks): void {
      const cleaned = sanitizeTextForSpeech(text);
      if (!cleaned) {
        callbacks.onDone();
        return;
      }

      const preferredVoiceId = getRuntimeSpeechPreferences().localTtsVoiceId;
      const requireLocalVoiceOnly = callbacks.requireLocalVoiceOnly === true;
      const web = getWebSpeechContext();
      if (web) {
        try {
          web.synthesis.cancel();
          const startedAt = Date.now();
          let settled = false;
          let bestVoice: TtsVoiceCandidate | null = null;
          if (typeof web.synthesis.getVoices === 'function') {
            try {
              bestVoice = selectBestChineseVoice(
                web.synthesis.getVoices() ?? [],
                preferredVoiceId,
                { requireLocalVoiceOnly }
              );
            } catch {
              bestVoice = null;
            }
            if (requireLocalVoiceOnly && !bestVoice) {
              callbacks.onError(
                '当前章节为仅本机保护，未检测到本机离线中文语音包，已暂停朗读以防文字发送至在线语音服务。'
              );
              return;
            }
          }
          if (requireLocalVoiceOnly && !bestVoice) {
            callbacks.onError(LOCAL_VOICE_MISSING);
            return;
          }
          const utterance = new web.UtteranceCtor(cleaned);
          utterance.lang = callbacks.language;
          utterance.rate = callbacks.rate;
          utterance.pitch = 1.0;
          if (bestVoice) {
            try {
              utterance.voice = bestVoice;
            } catch {
              if (requireLocalVoiceOnly) {
                callbacks.onError(LOCAL_VOICE_MISSING);
                return;
              }
            }
          }
          utterance.onend = () => {
            if (settled) return;
            settled = true;
            const elapsedMs = Date.now() - startedAt;
            // 无语音包 / 无头浏览器中 speechSynthesis.speak 会在数毫秒内静默触发 onend，
            // 若放行会导致连续自动翻章并虚标 100% 已读；此处拦截并优雅暂停提示。
            if (cleaned.length >= 6 && elapsedMs < 80) {
              callbacks.onError(
                '当前浏览器未检测到可用朗读语音包，已自动暂停听书（请检查系统语音引擎）'
              );
              return;
            }
            callbacks.onDone();
          };
          utterance.onerror = (event) => {
            if (settled) return;
            settled = true;
            const errCode = event?.error?.toLowerCase() ?? '';
            if (errCode === 'canceled' || errCode === 'interrupted') {
              return;
            }
            callbacks.onError(
              event?.error
                ? `浏览器语音朗读异常（${event.error}）`
                : '浏览器语音朗读发生未知异常'
            );
          };
          web.synthesis.speak(utterance);
          return;
        } catch (err) {
          callbacks.onError(
            err instanceof Error ? err.message : '浏览器语音朗读启动失败'
          );
          return;
        }
      }

      if (tryLoadExpoSpeech()) {
        speakCleanChunkedText(cleaned, {
          language: callbacks.language,
          rate: callbacks.rate,
          voiceId: preferredVoiceId,
          requireLocalVoiceOnly,
          onEnded: callbacks.onDone,
          onError: (error) => callbacks.onError(error.message),
        });
        return;
      }

      callbacks.onError(UNSUPPORTED_TTS_MESSAGE);
    },

    stop(): void {
      const web = getWebSpeechContext();
      if (web) {
        try {
          web.synthesis.cancel();
        } catch {
          // ignore cleanup failure
        }
      }
      if (!web) stopCleanSpeech();
    },
  };
}

/**
 * 创建跨平台 AI 听书连续朗读控制器。
 * 支持段落级连续播报、当前段高亮回调、暂停/继续、0.8x~1.5x 倍速、
 * 倒计时/播完本章即停睡眠定时，以及防重入与组件卸载清理。
 */
export function createBookReaderTtsController(
  deps?: BookReaderTtsControllerDeps
): BookReaderTtsController {
  const backend = deps?.backend ?? createDefaultTtsBackend();

  let disposed = false;
  let state: BookReaderTtsState = 'idle';
  let paragraphs: string[] = [];
  let currentIndex = 0;
  let rate: BookReaderTtsRate = 1;
  let language = 'zh-CN';
  let requireLocalVoiceOnly = false;
  let runToken = 0;

  let sleepTimerMode: BookReaderSleepTimerSetting = null;
  let sleepRemainingSec: number | null = null;
  let sleepIntervalId: ReturnType<typeof setInterval> | null = null;

  let activeOptions: BookReaderTtsStartOptions = {};

  const clearSleepInterval = (): void => {
    if (sleepIntervalId !== null) {
      clearInterval(sleepIntervalId);
      sleepIntervalId = null;
    }
  };

  const setState = (next: BookReaderTtsState): void => {
    if (state === next) return;
    state = next;
    if (!disposed) {
      try {
        activeOptions.onStateChange?.(next);
      } catch {
        // 避免外部回调异常破坏播放器状态机
      }
    }
  };

  const notifyParagraphChange = (idx: number): void => {
    if (disposed) return;
    try {
      activeOptions.onParagraphChange?.(idx);
    } catch {
      // ignore callback error
    }
  };

  const notifyError = (msg: string): void => {
    if (disposed) return;
    try {
      activeOptions.onError?.(msg);
    } catch {
      // ignore callback error
    }
  };

  const notifyComplete = (): void => {
    if (disposed) return;
    try {
      activeOptions.onComplete?.();
    } catch {
      // ignore callback error
    }
  };

  const stopInternal = (opts?: { clearSleep?: boolean }): void => {
    runToken += 1;
    backend.stop();
    if (opts?.clearSleep !== false) {
      clearSleepInterval();
      sleepTimerMode = null;
      sleepRemainingSec = null;
    }
    setState('idle');
  };

  const ensureSleepIntervalRunning = (): void => {
    clearSleepInterval();
    if (
      disposed ||
      state !== 'playing' ||
      typeof sleepTimerMode !== 'number' ||
      sleepRemainingSec === null ||
      sleepRemainingSec <= 0
    ) {
      return;
    }
    sleepIntervalId = setInterval(() => {
      if (disposed || state !== 'playing') {
        clearSleepInterval();
        return;
      }
      if (sleepRemainingSec === null) {
        clearSleepInterval();
        return;
      }
      sleepRemainingSec = Math.max(0, sleepRemainingSec - 1);
      if (sleepRemainingSec <= 0) {
        stopInternal({ clearSleep: true });
      }
    }, 1000);
  };

  const findNextNonEmptyIndex = (fromIndex: number): number => {
    for (let i = Math.max(0, fromIndex); i < paragraphs.length; i += 1) {
      if ((paragraphs[i] ?? '').trim().length > 0) {
        return i;
      }
    }
    return -1;
  };

  const speakAtIndex = (index: number, token: number): void => {
    if (disposed || token !== runToken || state !== 'playing') {
      return;
    }

    const nextIdx = findNextNonEmptyIndex(index);
    if (nextIdx < 0) {
      runToken += 1;
      clearSleepInterval();
      if (sleepTimerMode === 'chapter_end') {
        sleepTimerMode = null;
        sleepRemainingSec = null;
      }
      setState('idle');
      notifyComplete();
      return;
    }

    currentIndex = nextIdx;
    notifyParagraphChange(currentIndex);
    const text = sanitizeTextForSpeech(paragraphs[currentIndex] ?? '');

    const advanceToFollowing = (): void => {
      if (disposed || token !== runToken || state !== 'playing') {
        return;
      }
      const followingIdx = findNextNonEmptyIndex(currentIndex + 1);
      if (followingIdx < 0) {
        runToken += 1;
        clearSleepInterval();
        if (sleepTimerMode === 'chapter_end') {
          sleepTimerMode = null;
          sleepRemainingSec = null;
        }
        setState('idle');
        notifyComplete();
        return;
      }
      speakAtIndex(followingIdx, token);
    };

    if (!text) {
      advanceToFollowing();
      return;
    }

    backend.speak(text, {
      language,
      rate,
      requireLocalVoiceOnly,
      onDone: advanceToFollowing,
      onError: (msg: string) => {
        if (disposed || token !== runToken) {
          return;
        }
        stopInternal({ clearSleep: false });
        notifyError(msg || UNSUPPORTED_TTS_MESSAGE);
      },
    });
  };

  return {
    startParagraphs(
      nextParagraphs: readonly string[],
      options: BookReaderTtsStartOptions = {}
    ): void {
      if (disposed) return;

      // 防重入：先递增 token 并停止上一轮播报
      runToken += 1;
      const myToken = runToken;
      backend.stop();
      clearSleepInterval();

      activeOptions = { ...options };
      paragraphs = nextParagraphs.map((p) => (typeof p === 'string' ? p : ''));
      if (options.rate !== undefined) {
        rate = normalizeRate(options.rate);
      }
      language = options.language?.trim() || 'zh-CN';
      requireLocalVoiceOnly = options.requireLocalVoiceOnly === true;

      if (!backend.isAvailable()) {
        currentIndex = 0;
        setState('idle');
        notifyError(UNSUPPORTED_TTS_MESSAGE);
        return;
      }

      const startIdx = Math.max(
        0,
        Math.min(
          Math.floor(options.startIndex ?? 0),
          Math.max(0, paragraphs.length - 1)
        )
      );
      const firstPlayable = findNextNonEmptyIndex(startIdx);
      if (firstPlayable < 0) {
        currentIndex = 0;
        setState('idle');
        notifyComplete();
        return;
      }

      currentIndex = firstPlayable;
      setState('playing');
      ensureSleepIntervalRunning();
      speakAtIndex(firstPlayable, myToken);
    },

    pause(): void {
      if (disposed || state !== 'playing') return;
      runToken += 1;
      backend.stop();
      clearSleepInterval();
      setState('paused');
    },

    resume(): void {
      if (disposed || state !== 'paused') return;
      if (!backend.isAvailable()) {
        setState('idle');
        notifyError(UNSUPPORTED_TTS_MESSAGE);
        return;
      }
      runToken += 1;
      const myToken = runToken;
      setState('playing');
      ensureSleepIntervalRunning();
      speakAtIndex(currentIndex, myToken);
    },

    stop(): void {
      if (disposed) return;
      stopInternal({ clearSleep: true });
      currentIndex = 0;
    },

    setRate(nextRate: BookReaderTtsRate): void {
      if (disposed) return;
      const normalized = normalizeRate(nextRate);
      if (normalized === rate) return;
      rate = normalized;
      if (state === 'playing') {
        // 无缝以新倍速重播当前段，递增 token 防止旧段 onDone 误推进
        runToken += 1;
        const myToken = runToken;
        backend.stop();
        speakAtIndex(currentIndex, myToken);
      }
    },

    setSleepTimer(minutes: BookReaderSleepTimerSetting): void {
      if (disposed) return;
      clearSleepInterval();
      if (minutes === null) {
        sleepTimerMode = null;
        sleepRemainingSec = null;
        return;
      }
      if (minutes === 'chapter_end') {
        sleepTimerMode = 'chapter_end';
        sleepRemainingSec = null;
        return;
      }
      if (typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0) {
        sleepTimerMode = minutes;
        sleepRemainingSec = Math.max(1, Math.round(minutes * 60));
        ensureSleepIntervalRunning();
      } else {
        sleepTimerMode = null;
        sleepRemainingSec = null;
      }
    },

    getSnapshot(): BookReaderTtsSnapshot {
      return {
        state,
        currentIndex,
        totalParagraphs: paragraphs.length,
        rate,
        sleepTimerMode,
        sleepRemainingSec,
        isSupported: backend.isAvailable(),
      };
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      runToken += 1;
      clearSleepInterval();
      backend.stop();
      paragraphs = [];
      activeOptions = {};
      requireLocalVoiceOnly = false;
      state = 'idle';
      currentIndex = 0;
      sleepTimerMode = null;
      sleepRemainingSec = null;
    },
  };
}
