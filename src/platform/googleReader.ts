import {
  narrationPieces, NarrationError, NARRATION_PRIVATE, type NarrationPart,
} from '../infrastructure/voice/googleNarration';
import type { GeminiLiveVoiceName } from '../domain/types';
import type { BookReaderTtsBackend } from './bookReaderTts';
import { playNarration } from './clipPlayer';

type ReaderDeps = {
  voice: GeminiLiveVoiceName;
  request: (part: NarrationPart) => Promise<string>;
  onBuffering?: (busy: boolean) => void;
  play?: typeof playNarration;
};

/** One revocable playback session, never writes book text to storage.
 * Keep only the current chunk so changing speed doesn't bill again. */
export function createGoogleReader(deps: ReaderDeps): BookReaderTtsBackend {
  let active: AbortController | undefined;
  let current: { text: string; pcm: string } | null = null;
  const stop = () => {
    active?.abort();
    active = undefined;
    deps.onBuffering?.(false);
  };
  return {
    isAvailable: () => true,
    stop,
    speak(text, callbacks) {
      stop();
      if (callbacks.requireLocalVoiceOnly) {
        current = null;
        callbacks.onError(NARRATION_PRIVATE);
        return;
      }
      const { signal } = active = new AbortController();
      void (async () => {
        const pieces = narrationPieces(text);
        if (!pieces.length) throw new NarrationError('选中的段落没有可朗读文字。');
        for (const piece of pieces) {
          if (signal.aborted) return;
          if (!current || current.text !== piece) {
            deps.onBuffering?.(true);
            const pcm = await deps.request({
              text: piece, voice: deps.voice, signal, localOnly: false,
            });
            if (signal.aborted) return;
            current = { text: piece, pcm };
          }
          deps.onBuffering?.(false);
          await (deps.play ?? playNarration)(current.pcm, callbacks.rate, signal);
        }
        if (!signal.aborted) callbacks.onDone();
      })().catch((e) => {
        if (signal.aborted) return;
        deps.onBuffering?.(false);
        callbacks.onError(e instanceof NarrationError ? e.message : '语音未能播放，请重试。');
      });
    },
  };
}
