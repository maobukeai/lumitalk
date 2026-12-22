import {
  CHAPTER_NARRATION_MAX_CHARS,
  narrationPieces,
  NarrationError,
  NARRATION_PRIVATE,
  type NarrationPart,
  type StreamNarrationOptions,
} from '../infrastructure/voice/googleNarration';
import type { BookReaderTtsBackend } from './bookReaderTts';
import {
  createStreamingPcm24Player,
  playNarration,
  type StreamingPcm24Player,
} from './clipPlayer';

type ReaderDeps = {
  voice: string;
  request: (part: NarrationPart) => Promise<string>;
  /** 可选真流式 TTS：收到首包音频立即边下边播，大幅降低首字延迟 */
  stream?: (
    part: NarrationPart,
    onChunk: (pcm24Base64: string) => void,
    options?: StreamNarrationOptions
  ) => Promise<string>;
  /** paragraph（按段 200 字精听，默认）或 chapter（整章 1400 字大片一次流式连读省额度） */
  mode?: 'paragraph' | 'chapter';
  onBuffering?: (busy: boolean) => void;
  /** 实时汇报已播音频秒数，用于整章连读时同步推进正文段落高亮 */
  onPlaybackProgress?: (info: {
    playedSec: number;
    receivedSec: number;
    streamDone: boolean;
  }) => void;
  play?: typeof playNarration;
  createStreamPlayer?: typeof createStreamingPcm24Player;
};

/** One revocable playback session, never writes book text to storage.
 * Supports true SSE streaming playback (Web Audio) + bounded next-piece/next-paragraph
 * prefetch so paragraph 2+ starts instantaneously without re-billing on speed change. */
export function createGoogleReader(deps: ReaderDeps): BookReaderTtsBackend {
  let active: AbortController | undefined;
  let activePlayer: StreamingPcm24Player | null = null;
  let activePlayerHasAudio = false;
  let paused = false;
  let speakEpoch = 0;
  let prefetchAbort: AbortController | undefined;
  let prefetchedEntry: { text: string; promise: Promise<string> } | null = null;
  let queuedNextParagraphPiece: string | null = null;
  let current: { text: string; pcm: string } | null = null;
  let liveRate = 1;

  const setBufferingIfActive = (epoch: number, busy: boolean) => {
    if (epoch === speakEpoch) {
      deps.onBuffering?.(busy);
    }
  };

  const cancelPrefetch = () => {
    prefetchAbort?.abort();
    prefetchAbort = undefined;
    prefetchedEntry = null;
    queuedNextParagraphPiece = null;
  };

  const stop = () => {
    speakEpoch += 1;
    paused = false;
    activePlayerHasAudio = false;
    active?.abort();
    active = undefined;
    activePlayer?.stop();
    activePlayer = null;
    cancelPrefetch();
    deps.onBuffering?.(false);
  };

  const fetchPiece = (piece: string, signal: AbortSignal): Promise<string> => {
    if (prefetchedEntry && prefetchedEntry.text === piece) {
      const hit = prefetchedEntry.promise;
      prefetchedEntry = null;
      return hit;
    }
    return deps.request({
      text: piece,
      voice: deps.voice,
      signal,
      localOnly: false,
    });
  };

  const isChapterMode = deps.mode === 'chapter';
  const pieceMaxChars = isChapterMode ? CHAPTER_NARRATION_MAX_CHARS : 200;

  const startPrefetchPiece = (piece: string) => {
    // 整章模式本身已将整节合为 1 次大请求，禁止激进预取避免浪费 API 次数
    if (isChapterMode) return;
    if (!piece || (current && current.text === piece)) return;
    if (prefetchedEntry && prefetchedEntry.text === piece) return;
    prefetchAbort?.abort();
    const ctrl = new AbortController();
    prefetchAbort = ctrl;
    const loader = deps.stream
      ? deps.stream(
          { text: piece, voice: deps.voice, signal: ctrl.signal, localOnly: false },
          () => {}
        )
      : deps.request({
          text: piece,
          voice: deps.voice,
          signal: ctrl.signal,
          localOnly: false,
        });
    loader.catch(() => undefined);
    prefetchedEntry = { text: piece, promise: loader };
  };

  const backend: BookReaderTtsBackend = {
    isAvailable: () => true,
    stop,
    pause() {
      if (!activePlayer || !activePlayerHasAudio || paused) return false;
      if (activePlayer.pause?.()) {
        paused = true;
        return true;
      }
      return false;
    },
    resume() {
      if (!paused) return;
      paused = false;
      activePlayer?.resume?.();
    },
    dispose() {
      stop();
      current = null;
    },
    prefetch(nextParagraphText, options) {
      if (isChapterMode || options.requireLocalVoiceOnly) return;
      const pieces = narrationPieces(nextParagraphText, pieceMaxChars);
      queuedNextParagraphPiece = pieces[0] ?? null;
    },
    speak(text, callbacks) {
      // 保留命中预取缓存（段间切入时 stop() 不应丢掉刚预取好的本段首片）
      const pieces = isChapterMode
        ? narrationPieces(text, pieceMaxChars)
        : narrationPieces(text);
      const firstPiece = pieces[0];
      const preservedPrefetch =
        firstPiece && prefetchedEntry && prefetchedEntry.text === firstPiece
          ? { abort: prefetchAbort, entry: prefetchedEntry }
          : null;
      if (preservedPrefetch) {
        prefetchAbort = undefined;
        prefetchedEntry = null;
      }

      stop();
      if (callbacks.requireLocalVoiceOnly) {
        preservedPrefetch?.abort?.abort();
        current = null;
        callbacks.onError(NARRATION_PRIVATE);
        return;
      }

      if (preservedPrefetch) {
        prefetchAbort = preservedPrefetch.abort;
        prefetchedEntry = preservedPrefetch.entry;
      }

      const myEpoch = speakEpoch;
      liveRate = callbacks.rate;
      const { signal } = (active = new AbortController());
      const useStreaming = Boolean(deps.stream && !deps.play);

      const maybePrefetchUpcoming = (nextInParagraph?: string) => {
        if (signal.aborted || myEpoch !== speakEpoch) return;
        const target = nextInParagraph ?? queuedNextParagraphPiece;
        if (target) {
          startPrefetchPiece(target);
        }
      };

      void (async () => {
        if (!pieces.length) throw new NarrationError('选中的段落没有可朗读文字。');

        for (let i = 0; i < pieces.length; i += 1) {
          const piece = pieces[i]!;
          const nextPiece = pieces[i + 1];
          if (signal.aborted || myEpoch !== speakEpoch) return;

          const hasCached = current && current.text === piece;
          const hasPrefetched = prefetchedEntry && prefetchedEntry.text === piece;

          if (useStreaming && deps.stream) {
            const streamPlayer = await (
              deps.createStreamPlayer ?? createStreamingPcm24Player
            )(liveRate, signal);
            if (signal.aborted || myEpoch !== speakEpoch) return;

            if (streamPlayer) {
              activePlayer = streamPlayer;
              activePlayerHasAudio = false;
              let streamDone = false;
              let progressTimer: ReturnType<typeof setInterval> | null = null;
              const emitProgress = () => {
                if (
                  paused ||
                  signal.aborted ||
                  myEpoch !== speakEpoch ||
                  !deps.onPlaybackProgress
                ) {
                  return;
                }
                const playedSec = streamPlayer.getPlayedAudioSeconds?.() ?? 0;
                const receivedSec = streamPlayer.getReceivedAudioSeconds?.() ?? 0;
                if (receivedSec > 0 || playedSec > 0) {
                  deps.onPlaybackProgress({ playedSec, receivedSec, streamDone });
                }
              };
              if (deps.onPlaybackProgress) {
                progressTimer = setInterval(emitProgress, 100);
              }
              try {
                if (hasCached && current) {
                  setBufferingIfActive(myEpoch, false);
                  maybePrefetchUpcoming(nextPiece);
                  activePlayerHasAudio = streamPlayer.enqueue(current.pcm);
                  streamDone = true;
                  emitProgress();
                  await streamPlayer.waitUntilDrained();
                } else if (hasPrefetched) {
                  setBufferingIfActive(myEpoch, true);
                  const pcm = await fetchPiece(piece, signal);
                  if (signal.aborted || myEpoch !== speakEpoch) return;
                  current = { text: piece, pcm };
                  setBufferingIfActive(myEpoch, false);
                  maybePrefetchUpcoming(nextPiece);
                  activePlayerHasAudio = streamPlayer.enqueue(pcm);
                  streamDone = true;
                  emitProgress();
                  await streamPlayer.waitUntilDrained();
                } else {
                  setBufferingIfActive(myEpoch, true);
                  let gotFirstChunk = false;
                  const fullPcm = await deps.stream(
                    { text: piece, voice: deps.voice, signal, localOnly: false },
                    (chunk) => {
                      if (signal.aborted || myEpoch !== speakEpoch) return;
                      if (!gotFirstChunk) {
                        gotFirstChunk = true;
                        setBufferingIfActive(myEpoch, false);
                      }
                      if (streamPlayer.enqueue(chunk)) {
                        activePlayerHasAudio = true;
                      }
                    },
                    isChapterMode
                      ? { maxChars: pieceMaxChars + 200, collectPcm: false }
                      : undefined
                  );
                  if (signal.aborted || myEpoch !== speakEpoch) return;
                  streamDone = true;
                  emitProgress();
                  if (fullPcm) {
                    current = { text: piece, pcm: fullPcm };
                  }
                  maybePrefetchUpcoming(nextPiece);
                  await streamPlayer.waitUntilDrained();
                }
              } finally {
                if (progressTimer !== null) {
                  clearInterval(progressTimer);
                  progressTimer = null;
                }
                if (activePlayer === streamPlayer) {
                  activePlayer = null;
                  activePlayerHasAudio = false;
                }
                paused = false;
                streamPlayer.stop();
                setBufferingIfActive(myEpoch, false);
              }
              continue;
            }
          }

          if (!current || current.text !== piece) {
            setBufferingIfActive(myEpoch, true);
            const pcm = await fetchPiece(piece, signal);
            if (signal.aborted || myEpoch !== speakEpoch) return;
            current = { text: piece, pcm };
          }
          setBufferingIfActive(myEpoch, false);
          if (nextPiece) {
            startPrefetchPiece(nextPiece);
          }
          await (deps.play ?? playNarration)(current.pcm, liveRate, signal);
        }
        if (!signal.aborted && myEpoch === speakEpoch) callbacks.onDone();
      })().catch((e) => {
        if (signal.aborted || myEpoch !== speakEpoch) return;
        setBufferingIfActive(myEpoch, false);
        callbacks.onError(
          e instanceof NarrationError ? e.message : '语音未能播放，请重试。'
        );
      });
    },
  };

  // 当使用自定义流式通道时允许实时无缝改速（无需重播）；
  // 若外部仅传入自定义 play（如旧版单测），保留控制器默认按新速度重放 current.pcm 行为
  if (deps.stream && !deps.play) {
    backend.setPlaybackRate = (nextRate: number) => {
      liveRate = nextRate;
      activePlayer?.setRate(nextRate);
    };
  }

  return backend;
}
