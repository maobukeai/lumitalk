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
} from './clipPlayer';
import { NarrationPlayback } from './narrationPlayback';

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
  const playback = new NarrationPlayback(deps.play);
  let speakEpoch = 0;
  let prefetchAbort: AbortController | undefined;
  let prefetchedEntry: { text: string; promise: Promise<string> } | null = null;
  let queuedNextParagraphPiece: string | null = null;
  let current: { text: string; pcm: string } | null = null;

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
    active?.abort();
    active = undefined;
    playback.stop();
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
    pause: () => playback.pause(),
    resume: () => playback.resume(),
    // 兼容未提供控制句柄的自定义播放器，此时控制器用缓存重播。
    get setPlaybackRate() {
      return playback.supportsRateChange ? (rate: number) => playback.setRate(rate) : undefined;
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
      playback.rate = callbacks.rate;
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
            )(playback.rate, signal);
            if (signal.aborted || myEpoch !== speakEpoch) {
              streamPlayer?.stop();
              return;
            }

            if (streamPlayer) {
              playback.startStream(streamPlayer);
              let streamDone = false;
              let progressTimer: ReturnType<typeof setInterval> | null = null;
              const emitProgress = () => {
                if (
                  playback.paused ||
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
                  playback.enqueue(current.pcm);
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
                  playback.enqueue(pcm);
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
                      playback.enqueue(chunk);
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
                playback.finishStream(streamPlayer);
                setBufferingIfActive(myEpoch, false);
              }
              continue;
            }
          }

          // 原生按短片顺序播放，外层章节进度只在所有短片播完后推进一次。
          const clips = isChapterMode ? narrationPieces(piece) : [piece];
          for (const text of clips) {
            if (signal.aborted || myEpoch !== speakEpoch) return;
            if (!current || current.text !== text) {
              setBufferingIfActive(myEpoch, true);
              const pcm = isChapterMode && useStreaming && deps.stream
                ? await deps.stream(
                    { text, voice: deps.voice, signal, localOnly: false },
                    () => {},
                    { collectPcm: true }
                  )
                : await fetchPiece(text, signal);
              if (signal.aborted || myEpoch !== speakEpoch) return;
              current = { text, pcm };
            }
            setBufferingIfActive(myEpoch, false);
            maybePrefetchUpcoming(nextPiece);
            await playback.playClip(current.pcm, signal);
          }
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

  return backend;
}
