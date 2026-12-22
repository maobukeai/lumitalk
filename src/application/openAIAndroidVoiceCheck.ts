import { fetch as expoFetch } from 'expo/fetch';
import {
  connectOpenAIRealtime,
  type OpenAIRealtimeConnection,
  type OpenAIRealtimeEvent,
} from '../infrastructure/voice/openaiRealtimeTransport';
import { RealtimePcmUpsampler } from '../infrastructure/voice/realtimePcmUpsampler';
import {
  base64ToBytes,
  base64ToPcm16,
  buildPcmWavDataUri,
  bytesToBase64,
  pcm16ToBase64,
  PCM_INPUT_SAMPLE_RATE,
  PCM_OUTPUT_SAMPLE_RATE,
} from '../infrastructure/voice/webAudioBridge';
import type { LivePcmModule } from '../platform/livePcm';

export const OPENAI_CHECK_DURATION_SECONDS = 90;

export interface OpenAIAndroidCheckConfig {
  brokerUrl: string;
  accessCode: string;
}

export interface OpenAIAndroidCheckRecording {
  userUri: string | null;
  assistantUri: string | null;
}

type TrackedAudio = LivePcmModule & Required<
  Pick<LivePcmModule, 'enqueueTracked' | 'playedFrames' | 'interruptAndGetPlayedFrames'>
>;

interface QueuedItem {
  key: string;
  id: string;
  responseId: string;
  contentIndex: number;
  startFrame: number;
  endFrame: number;
  chunks: Uint8Array[];
}

interface CheckOptions extends OpenAIAndroidCheckConfig {
  audio: LivePcmModule;
  signal: AbortSignal;
  onRoute: (route: string) => void;
  onInterrupt: () => void;
  onTranscript: (event: Extract<OpenAIRealtimeEvent, { type: 'transcript' }>) => void;
  onFinish: (recording: OpenAIAndroidCheckRecording, reason: string) => void;
}

export interface OpenAIAndroidCheckCall {
  setMuted(muted: boolean): Promise<void>;
  setSpeaker(speaker: boolean): Promise<boolean>;
  finish(): Promise<void>;
}

export { RealtimePcmUpsampler };

/** Frames known to have played in this native queue epoch. */
function archivePlayed(items: readonly QueuedItem[], played: number, target: string[]) {
  for (const item of items) {
    let remaining = Math.max(0, Math.min(played, item.endFrame) - item.startFrame) * 2;
    for (const chunk of item.chunks) {
      if (remaining === 0) break;
      const count = Math.min(chunk.length, remaining);
      target.push(bytesToBase64(chunk.subarray(0, count)));
      remaining -= count;
    }
  }
}

function requireTracking(audio: LivePcmModule): TrackedAudio {
  if (audio.enqueueTracked && audio.playedFrames && audio.interruptAndGetPlayedFrames) {
    return audio as TrackedAudio;
  }
  throw new Error('此安装包缺少播放进度检测，请更新 Android 验证包。');
}

export async function checkOpenAIAndroidConnection(config: OpenAIAndroidCheckConfig, signal: AbortSignal) {
  const connection = await connectOpenAIRealtime({ ...config, signal, fetchImpl: expoFetch, probe: true });
  connection.close();
}

let nextCheckId = 1_000_000;

export async function startOpenAIAndroidCheck(options: CheckOptions): Promise<OpenAIAndroidCheckCall> {
  const audio = requireTracking(options.audio);
  const id = ++nextCheckId;
  const { signal, onFinish, onInterrupt, onRoute, onTranscript } = options;
  const microphone: string[] = [];
  const assistant: string[] = [];
  const activeResponses = new Set<string>();
  const discardedResponses = new Set<string>();
  const subscriptions: Array<{ remove(): void }> = [];
  let queuedItems: QueuedItem[] = [];
  let queueEnd = 0;
  let lastHeard = 0;
  let upsampler = new RealtimePcmUpsampler();
  let muted = false;
  let startedAudio = false;
  let ended = false;
  let connection: OpenAIRealtimeConnection | undefined;
  let audioOperation: Promise<void> = Promise.resolve();
  let ending: Promise<void> | undefined;
  let limit: ReturnType<typeof setTimeout> | undefined;
  let progress: ReturnType<typeof setInterval> | undefined;

  function flushPlayback(): { played: number; measured: boolean } {
    if (!startedAudio) return { played: 0, measured: true };
    let measured = queueEnd === 0;
    try {
      const played = audio.interruptAndGetPlayedFrames(id);
      if (played >= 0) {
        lastHeard = Math.min(played, queueEnd);
        measured = true;
      }
    } catch {
      // Use the last successful native snapshot if the audio device was lost.
    }
    const played = lastHeard;
    archivePlayed(queuedItems, played, assistant);
    lastHeard = 0;
    queueEnd = 0;
    return { played, measured };
  }

  function stop(reason: string): Promise<void> {
    if (ending) return ending;
    ended = true;
    signal.removeEventListener('abort', abort);
    if (limit) clearTimeout(limit);
    if (progress) clearInterval(progress);
    for (const subscription of subscriptions) subscription.remove();
    const { measured } = flushPlayback();
    queuedItems = [];
    connection?.close();
    ending = audioOperation.catch(() => {}).then(async () => {
      if (startedAudio) await audio.close(id).catch(() => {});
      const userUri = buildPcmWavDataUri(
        microphone, PCM_INPUT_SAMPLE_RATE, OPENAI_CHECK_DURATION_SECONDS * PCM_INPUT_SAMPLE_RATE * 2
      )?.audioUri ?? null;
      const assistantUri = buildPcmWavDataUri(
        assistant, PCM_OUTPUT_SAMPLE_RATE, OPENAI_CHECK_DURATION_SECONDS * PCM_OUTPUT_SAMPLE_RATE * 2
      )?.audioUri ?? null;
      onFinish(
        { userUri, assistantUri },
        measured ? reason : `${reason} 当前播放位置不可用，只保留已确认播放的语音。`
      );
    });
    return ending;
  }

  function abort() {
    void stop('通话已停止。');
  }

  function handleInterrupt() {
    if (queuedItems.length === 0 && activeResponses.size === 0) return;
    const { played, measured } = flushPlayback();
    if (!measured) {
      queuedItems = [];
      void stop('插话时无法确认播放位置，测试已停止。');
      return;
    }
    for (const responseId of activeResponses) discardedResponses.add(responseId);
    let interrupted = activeResponses.size > 0;
    for (const item of queuedItems) {
      const heardFrames = Math.max(0, Math.min(played, item.endFrame) - item.startFrame);
      if (played < item.endFrame || activeResponses.has(item.responseId)) {
        discardedResponses.add(item.responseId);
        connection?.truncateAudio(item.id, item.contentIndex, Math.floor(heardFrames * 1000 / PCM_OUTPUT_SAMPLE_RATE));
        interrupted = true;
      }
    }
    queuedItems = [];
    if (interrupted) onInterrupt();
  }

  function handleEvent(event: OpenAIRealtimeEvent) {
    if (ended || !startedAudio) return;
    switch (event.type) {
      case 'responseStarted':
        activeResponses.add(event.responseId);
        return;
      case 'responseDone':
        activeResponses.delete(event.responseId);
        return;
      case 'speechStarted':
        handleInterrupt();
        return;
      case 'transcript':
        if (event.speaker === 'user' || !discardedResponses.has(event.responseId)) onTranscript(event);
        return;
      case 'disconnect':
        void stop('连接已断开，可以回听已录下的音频。');
        return;
      case 'error':
        void stop(event.message);
        return;
      case 'audio': {
        if (discardedResponses.has(event.responseId)) return;
        const bytes = base64ToBytes(event.delta);
        if (bytes.length === 0 || bytes.length % 2 !== 0) return;
        const key = `${event.itemId}:${event.contentIndex}`;
        let item = queuedItems.at(-1);
        if (item?.key !== key) {
          // Interleaving two PCM items would make item-relative truncation ambiguous.
          if (queuedItems.some((other) => other.key === key)) {
            void stop('收到交错的语音片段，测试已停止。');
            return;
          }
          item = { key, id: event.itemId, responseId: event.responseId, contentIndex: event.contentIndex,
            startFrame: queueEnd, endFrame: queueEnd, chunks: [] };
          queuedItems.push(item);
        }
        if (!audio.enqueueTracked(id, event.delta)) {
          void stop('音频播放队列不可用，测试已停止。');
          return;
        }
        item.chunks.push(bytes);
        queueEnd += bytes.length / 2;
        item.endFrame = queueEnd;
        return;
      }
    }
  }

  signal.addEventListener('abort', abort, { once: true });
  try {
    connection = await connectOpenAIRealtime({
      brokerUrl: options.brokerUrl,
      accessCode: options.accessCode,
      signal,
      fetchImpl: expoFetch,
      onEvent: handleEvent,
    });
    if (signal.aborted || ended) throw new Error('连接已取消。');
    subscriptions.push(audio.addListener('onPcm', (event) => {
      if (event.id !== id || !event.data || muted || ended) return;
      microphone.push(event.data);
      const input = upsampler.convert(base64ToPcm16(event.data));
      if (input.length) connection?.appendAudio(pcm16ToBase64(input));
    }));
    subscriptions.push(audio.addListener('onAudioFailure', (event) => {
      if (event.id === id) void stop('音频设备已关闭。回到晴语后可以重新测试。');
    }));
    subscriptions.push(audio.addListener('onOutputChange', (event) => {
      if (event.id === id && event.data) onRoute(event.data);
    }));
    startedAudio = true;
    audioOperation = audio.startInput(id);
    await audioOperation;
    if (signal.aborted || ended) throw new Error('通话已结束。');
    limit = setTimeout(() => void stop('已达到本次测试的 90 秒上限。'), OPENAI_CHECK_DURATION_SECONDS * 1000);
    progress = setInterval(() => {
      try {
        const played = audio.playedFrames(id);
        if (played >= 0) lastHeard = Math.min(played, queueEnd);
      } catch {
        void stop('无法读取播放进度，测试已停止。');
      }
    }, 150);
    return {
      async setMuted(next: boolean) {
        if (ended || muted === next) return;
        muted = next;
        upsampler = new RealtimePcmUpsampler();
        audioOperation = audioOperation.then(async () => {
          if (ended) return;
          if (next) await audio.stopInput(id);
          else await audio.startInput(id);
        });
        try {
          await audioOperation;
        } catch {
          void stop('无法切换麦克风，测试已停止。');
          throw new Error('无法切换麦克风。');
        }
      },
      async setSpeaker(speaker: boolean) {
        return !ended && (await audio.setSpeaker?.(id, speaker)) === true;
      },
      finish: () => stop('通话结束。回听双方各自的原声。'),
    };
  } catch (error) {
    connection?.close();
    await stop(error instanceof Error ? error.message : '未能完成通话连接。');
    throw error;
  }
}
