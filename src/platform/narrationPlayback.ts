import { NarrationError } from '../infrastructure/voice/googleNarration';
import {
  base64ToBytes,
  bytesToBase64,
  MAX_PCM_CONCAT_BYTES,
  PCM_OUTPUT_SAMPLE_RATE,
} from '../infrastructure/voice/webAudioBridge';
import { playNarration, type NativeClipPlayback, type StreamingPcm24Player } from './clipPlayer';

/** 每个听书后端只控制当前一段。旧请求的清理不能覆盖新播放器或暂停状态。 */
export class NarrationPlayback {
  private stream: StreamingPcm24Player | null = null;
  private streamHasAudio = false;
  private clip: NativeClipPlayback | null = null;
  rate = 1;
  paused = false;

  constructor(private readonly play?: typeof playNarration) {}

  private get active() {
    return this.streamHasAudio ? this.stream : this.clip;
  }

  get supportsRateChange() {
    return !this.play || !!this.clip;
  }

  pause() {
    if (this.paused || !this.active?.pause?.()) return false;
    this.paused = true;
    return true;
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.active?.resume?.();
  }

  setRate(rate: number) {
    if (!Number.isFinite(rate) || rate <= 0) return;
    this.rate = rate;
    (this.stream ?? this.clip)?.setRate(rate);
  }

  stop() {
    this.paused = false;
    this.streamHasAudio = false;
    this.stream?.stop();
    this.stream = null;
    // 文件播放器由本轮 AbortSignal 停止。
    this.clip = null;
  }

  startStream(player: StreamingPcm24Player) {
    this.stream = player;
    this.streamHasAudio = false;
  }

  enqueue(chunk: string) {
    if (this.stream?.enqueue(chunk)) this.streamHasAudio = true;
  }

  finishStream(player: StreamingPcm24Player) {
    if (this.stream === player) this.stop();
  }

  async playClip(pcm: string, signal: AbortSignal) {
    if (signal.aborted) return;
    if (!pcm) throw new NarrationError('未收到完整朗读音频，请重试。');
    const initialRate = this.rate;
    try {
      await (this.play ?? playNarration)(pcm, initialRate, signal, next => {
        if (signal.aborted) return;
        this.clip = next;
        if (initialRate !== this.rate) next?.setRate(this.rate);
      });
    } finally {
      if (!signal.aborted) {
        this.clip = null;
        this.paused = false;
      }
    }
  }
}

/** 非流式 Live 播放按单个文件的大小分批，完整一轮的内存上限按最长朗读时长计算。 */
export class LiveNarrationBuffer {
  private readonly batches: Uint8Array[] = [];
  private readonly maxBytes: number;
  private length = 0;

  constructor(maxDurationMs: number) {
    this.maxBytes = (maxDurationMs / 1000) * PCM_OUTPUT_SAMPLE_RATE * 2;
  }

  append(chunk: string) {
    const bytes = base64ToBytes(chunk);
    if (this.length + bytes.byteLength > this.maxBytes) {
      throw new NarrationError('单次实时朗读时间过长，请分段重试。');
    }
    for (let offset = 0; offset < bytes.byteLength;) {
      const position = this.length % MAX_PCM_CONCAT_BYTES;
      if (!position) this.batches.push(new Uint8Array(MAX_PCM_CONCAT_BYTES));
      const count = Math.min(bytes.byteLength - offset, MAX_PCM_CONCAT_BYTES - position);
      this.batches.at(-1)!.set(bytes.subarray(offset, offset + count), position);
      offset += count;
      this.length += count;
    }
  }

  async playAll(playback: NarrationPlayback, signal: AbortSignal) {
    if (!this.length || this.length % 2) {
      throw new NarrationError('实时语音未返回完整音频，请重试。');
    }
    while (this.batches.length && !signal.aborted) {
      const batch = this.batches.shift()!.subarray(0, this.length);
      this.length -= batch.byteLength;
      await playback.playClip(bytesToBase64(batch), signal);
    }
  }
}
