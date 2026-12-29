/**
 * 晴语（LumiTalk）v2.0 Web 端实时音频桥接层（WebAudioBridge）
 *
 * 供 Expo Web 直接跑通真实 Gemini Live 语音通话：
 * 1. 纯 PCM / Base64 / 16kHz 重采样 / WAV 封装工具函数（纯 TS，支持 Node/Vitest 单元测试）
 * 2. WebMicrophoneCapture：采集麦克风音频并实时重采样输出 16kHz PCM16 Base64 帧
 * 3. WebPcm24Player：接收 Gemini Live 24kHz PCM16 Base64 流并无缝排队播放，支持 interrupt() 瞬时清空
 * 4. WebAudioBridge：统一生命周期管理
 */

export const PCM_INPUT_SAMPLE_RATE = 16_000;
export const PCM_OUTPUT_SAMPLE_RATE = 24_000;
/** 单轮 PCM 原始字节拼接安全上限（1.2MB），防止单轮录音过长撑爆内存与 IndexedDB */
export const MAX_PCM_CONCAT_BYTES = 1_200_000;

export interface PcmWavDataUriResult {
  audioUri: string;
  durationSec: number;
  mimeType: 'audio/wav';
}

export type AudioBridgeErrorCode =
  | 'MIC_PERMISSION_DENIED'
  | 'AUDIO_UNAVAILABLE'
  | 'RECORDING_ERROR';

export class AudioBridgeError extends Error {
  readonly code: AudioBridgeErrorCode;

  constructor(code: AudioBridgeErrorCode, message: string) {
    super(message);
    this.name = 'AudioBridgeError';
    this.code = code;
  }
}

export interface AudioCaptureHandle {
  readonly captureId: number;
  stop(): Promise<void>;
}

/** A local input stream with no receiver until the online handshake succeeds. */
export interface PreparedLiveCapture {
  activate(onAudioChunk: (audioBase64: string) => void): AudioCaptureHandle;
  release(): Promise<void>;
}

export interface AudioBridge {
  readonly supportsPcmStreaming?: boolean;
  readonly supportsTrackedPcmPlayback?: boolean;
  prepareLiveCapture?(signal: AbortSignal): Promise<PreparedLiveCapture>;
  /** Native duplex stream. startCapture remains available for utterance/file transports. */
  startLiveCapture?(
    onAudioChunk: (audioBase64: string) => void,
    onFailure: (message: string) => void
  ): Promise<AudioCaptureHandle | void>;
  startCapture(
    onAudioChunk: (audioBase64: string) => void,
    onCommit?: () => Promise<void> | void
  ): Promise<AudioCaptureHandle | void>;
  stopCapture?(options?: {
    commit?: boolean;
    captureId?: number;
  }): Promise<string | null | void>;
  setMuted(muted: boolean): void;
  playAudioChunk(pcm24Base64: string): void;
  interruptPlayback(): void;
  /** Enqueue into the tracked native stream. False means no frames entered its queue. */
  playTrackedAudioChunk?(pcm24Base64: string): boolean;
  /** Stop playback and return played 24 kHz frames for the previous queue epoch. */
  interruptPlaybackAndGetFrames?(): number | null;
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// 1. 纯音频编解码与重采样工具（零浏览器全局依赖）
// ---------------------------------------------------------------------------

const BASE64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.btoa === 'function') {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
      binary += String.fromCharCode(...sub);
    }
    return (g.btoa as (input: string) => string)(binary);
  }

  let output = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1] ?? 0;
    const b2 = bytes[i + 2] ?? 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64_CHARS[(triple >> 18) & 0x3f]!;
    output += BASE64_CHARS[(triple >> 12) & 0x3f]!;
    output += i + 1 < bytes.length ? BASE64_CHARS[(triple >> 6) & 0x3f]! : '=';
    output += i + 2 < bytes.length ? BASE64_CHARS[triple & 0x3f]! : '=';
  }
  return output;
}

export function base64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/[\r\n\s]/g, '');
  if (!cleaned) return new Uint8Array(0);

  const g = globalThis as Record<string, unknown>;
  if (typeof g.atob === 'function') {
    const binary = (g.atob as (input: string) => string)(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  const outputLen = Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
  const bytes = new Uint8Array(outputLen);
  let byteIdx = 0;

  for (let i = 0; i < cleaned.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(cleaned[i] ?? 'A');
    const c1 = BASE64_CHARS.indexOf(cleaned[i + 1] ?? 'A');
    const c2 = cleaned[i + 2] === '=' ? 0 : BASE64_CHARS.indexOf(cleaned[i + 2] ?? 'A');
    const c3 = cleaned[i + 3] === '=' ? 0 : BASE64_CHARS.indexOf(cleaned[i + 3] ?? 'A');
    const triple = ((c0 & 0x3f) << 18) | ((c1 & 0x3f) << 12) | ((c2 & 0x3f) << 6) | (c3 & 0x3f);

    if (byteIdx < outputLen) bytes[byteIdx++] = (triple >> 16) & 0xff;
    if (byteIdx < outputLen) bytes[byteIdx++] = (triple >> 8) & 0xff;
    if (byteIdx < outputLen) bytes[byteIdx++] = triple & 0xff;
  }

  return bytes;
}

/**
 * 将 [-1, 1] Float32 PCM 转为 Little-Endian Int16 PCM
 */
export function float32ToPcm16(samples: Float32Array): Int16Array {
  const pcm16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i] ?? 0));
    pcm16[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }
  return pcm16;
}

/**
 * 将 Int16 PCM 转为 [-1, 1] Float32 PCM
 */
export function pcm16ToFloat32(pcm16: Int16Array): Float32Array {
  const floats = new Float32Array(pcm16.length);
  for (let i = 0; i < pcm16.length; i += 1) {
    const sample = pcm16[i] ?? 0;
    floats[i] = sample < 0 ? sample / 0x8000 : sample / 0x7fff;
  }
  return floats;
}

/**
 * 线性插值重采样至目标采样率（默认 16kHz）
 */
export function downsampleTo16kHz(
  samples: Float32Array,
  inputSampleRate: number,
  targetSampleRate = PCM_INPUT_SAMPLE_RATE
): Float32Array {
  if (
    samples.length === 0 ||
    inputSampleRate <= 0 ||
    inputSampleRate === targetSampleRate
  ) {
    return samples;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outputLength = Math.max(1, Math.floor(samples.length / ratio));
  const result = new Float32Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const srcPos = i * ratio;
    const leftIdx = Math.floor(srcPos);
    const rightIdx = Math.min(leftIdx + 1, samples.length - 1);
    const frac = srcPos - leftIdx;
    const left = samples[leftIdx] ?? 0;
    const right = samples[rightIdx] ?? left;
    result[i] = left + (right - left) * frac;
  }

  return result;
}

export function pcm16ToBase64(pcm16: Int16Array): string {
  const bytes = new Uint8Array(pcm16.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pcm16.length; i += 1) {
    view.setInt16(i * 2, pcm16[i] ?? 0, true);
  }
  return bytesToBase64(bytes);
}

export function base64ToPcm16(base64: string): Int16Array {
  const bytes = base64ToBytes(base64);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const pcm16 = new Int16Array(sampleCount);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    pcm16[i] = view.getInt16(i * 2, true);
  }
  return pcm16;
}

/**
 * 将原始 16-bit Little-Endian 单声道 PCM Base64 封装为标准 WAV Base64，
 * 供标准 HTTPS `generateContent` 音频理解接口稳定解码。
 */
export function createWavFromPcm16Base64(
  pcm16Base64: string,
  sampleRate = PCM_INPUT_SAMPLE_RATE
): string {
  const pcmBytes = base64ToBytes(pcm16Base64);
  // 若已经是 RIFF/WAVE 头，直接透传避免重复封装
  if (
    pcmBytes.length >= 12 &&
    pcmBytes[0] === 0x52 &&
    pcmBytes[1] === 0x49 &&
    pcmBytes[2] === 0x46 &&
    pcmBytes[3] === 0x46
  ) {
    return pcm16Base64;
  }

  const headerSize = 44;
  const wavBytes = new Uint8Array(headerSize + pcmBytes.length);
  const view = new DataView(wavBytes.buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      wavBytes[offset + i] = text.charCodeAt(i);
    }
  };

  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, pcmBytes.length, true);
  wavBytes.set(pcmBytes, headerSize);

  return bytesToBase64(wavBytes);
}

/**
 * 拼接多个 16-bit PCM Base64 分片为一个连续 Base64 字符串。
 * 带安全最大字节上限（默认 1.2MB），并保持 2 字节（Int16 采样）对齐，防止单轮过长撑爆内存/IndexedDB。
 */
export function concatPcm16Base64Chunks(
  chunks: readonly string[],
  maxBytes = MAX_PCM_CONCAT_BYTES
): string {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return '';
  }

  const safeLimit =
    Number.isFinite(maxBytes) && maxBytes >= 2
      ? Math.floor(maxBytes / 2) * 2
      : MAX_PCM_CONCAT_BYTES;

  const decodedParts: Uint8Array[] = [];
  let totalBytes = 0;

  for (const rawChunk of chunks) {
    if (typeof rawChunk !== 'string') continue;
    const trimmed = rawChunk.trim();
    if (!trimmed) continue;

    const bytes = base64ToBytes(trimmed);
    if (bytes.byteLength === 0) continue;

    const remaining = safeLimit - totalBytes;
    if (remaining < 2) break;

    if (bytes.byteLength <= remaining) {
      decodedParts.push(bytes);
      totalBytes += bytes.byteLength;
    } else {
      const alignedTake = Math.floor(remaining / 2) * 2;
      if (alignedTake >= 2) {
        decodedParts.push(bytes.subarray(0, alignedTake));
        totalBytes += alignedTake;
      }
      break;
    }
  }

  if (totalBytes === 0) {
    return '';
  }

  // 保证 16-bit PCM 总长度为偶数
  const alignedTotal = Math.floor(totalBytes / 2) * 2;
  if (alignedTotal === 0) {
    return '';
  }

  const merged = new Uint8Array(alignedTotal);
  let offset = 0;
  for (const part of decodedParts) {
    const remaining = alignedTotal - offset;
    if (remaining <= 0) break;
    if (part.byteLength <= remaining) {
      merged.set(part, offset);
      offset += part.byteLength;
    } else {
      merged.set(part.subarray(0, remaining), offset);
      offset += remaining;
    }
  }

  return bytesToBase64(merged);
}

/**
 * 将多个 16-bit Little-Endian 单声道 PCM Base64 分片合并并封装为标准可回放 WAV Data URI。
 * 返回 `{ audioUri: 'data:audio/wav;base64,...', durationSec, mimeType: 'audio/wav' }`；无有效音频时返回 null。
 */
export function buildPcmWavDataUri(
  chunks: readonly string[],
  sampleRate: number,
  maxBytes = MAX_PCM_CONCAT_BYTES
): PcmWavDataUriResult | null {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    return null;
  }

  const mergedPcmBase64 = concatPcm16Base64Chunks(chunks, maxBytes);
  if (!mergedPcmBase64) {
    return null;
  }

  const mergedBytes = base64ToBytes(mergedPcmBase64);
  if (mergedBytes.byteLength === 0) {
    return null;
  }

  const hasRiffHeader =
    mergedBytes.byteLength >= 44 &&
    mergedBytes[0] === 0x52 &&
    mergedBytes[1] === 0x49 &&
    mergedBytes[2] === 0x46 &&
    mergedBytes[3] === 0x46;

  const pcmByteLength = hasRiffHeader
    ? Math.max(0, mergedBytes.byteLength - 44)
    : mergedBytes.byteLength;

  if (pcmByteLength === 0) {
    return null;
  }

  const durationSec = Math.max(
    1,
    Math.round(pcmByteLength / (sampleRate * 2))
  );
  const wavBase64 = createWavFromPcm16Base64(mergedPcmBase64, sampleRate);

  return {
    audioUri: `data:audio/wav;base64,${wavBase64}`,
    durationSec,
    mimeType: 'audio/wav',
  };
}

// ---------------------------------------------------------------------------
// 2. 轻量浏览器 Web Audio 结构化类型（避免 SSR/Node 类型冲突）
// ---------------------------------------------------------------------------

export interface WebAudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface WebAudioBufferSourceLike {
  buffer: WebAudioBufferLike | null;
  onended: (() => void) | null;
  connect(destination: unknown): void;
  disconnect(): void;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface WebScriptProcessorLike {
  onaudioprocess:
    | ((event: { inputBuffer: WebAudioBufferLike }) => void)
    | null;
  connect(destination: unknown): void;
  disconnect(): void;
}

export interface WebMediaStreamSourceLike {
  connect(destination: unknown): void;
  disconnect(): void;
}

export interface WebGainNodeLike {
  readonly gain: { value: number };
  connect(destination: unknown): void;
  disconnect(): void;
}

export interface WebAudioContextLike {
  readonly sampleRate: number;
  readonly currentTime: number;
  readonly state: string;
  readonly destination: unknown;
  resume(): Promise<void>;
  close(): Promise<void>;
  createBuffer(
    numberOfChannels: number,
    length: number,
    sampleRate: number
  ): WebAudioBufferLike;
  createBufferSource(): WebAudioBufferSourceLike;
  createGain?(): WebGainNodeLike;
  createMediaStreamSource(stream: unknown): WebMediaStreamSourceLike;
  createScriptProcessor(
    bufferSize: number,
    numberOfInputChannels: number,
    numberOfOutputChannels: number
  ): WebScriptProcessorLike;
}

export interface WebMediaTrackLike {
  readonly kind?: string;
  readonly readyState?: string;
  stop(): void;
}

export interface WebMediaStreamLike {
  getTracks(): WebMediaTrackLike[];
}

export type AudioContextFactory = (options?: {
  sampleRate?: number;
}) => WebAudioContextLike;

function getDefaultAudioContextFactory(): AudioContextFactory {
  return (options) => {
    const g = globalThis as Record<string, unknown>;
    const Ctor = (g.AudioContext ?? g.webkitAudioContext) as
      | (new (opts?: { sampleRate?: number }) => WebAudioContextLike)
      | undefined;

    if (!Ctor) {
      throw new Error('当前浏览器环境不支持 Web Audio API，无法启动实时语音音频通道。');
    }

    try {
      return new Ctor(options);
    } catch {
      return new Ctor();
    }
  };
}

// ---------------------------------------------------------------------------
// 3. WebMicrophoneCapture：采集麦克风 -> 16kHz PCM Base64
// ---------------------------------------------------------------------------

export interface WebMicrophoneCaptureOptions {
  bufferSize?: number;
  audioContextFactory?: AudioContextFactory;
  getUserMedia?: (
    constraints: Record<string, unknown>
  ) => Promise<WebMediaStreamLike>;
}

interface MicrophoneCaptureInstance {
  readonly captureId: number;
  stream: WebMediaStreamLike | null;
  ctx: WebAudioContextLike | null;
  source: WebMediaStreamSourceLike | null;
  processor: WebScriptProcessorLike | null;
  sinkGain: WebGainNodeLike | null;
  stopped: boolean;
}

export class WebMicrophoneCapture {
  private readonly bufferSize: number;
  private readonly createAudioContext: AudioContextFactory;
  private readonly getUserMediaImpl?: (
    constraints: Record<string, unknown>
  ) => Promise<WebMediaStreamLike>;

  private muted = false;
  private captureGeneration = 0;
  private activeCaptureId: number | null = null;
  private readonly captureInstances = new Map<
    number,
    MicrophoneCaptureInstance
  >();

  constructor(options?: WebMicrophoneCaptureOptions) {
    // 2048 采样（16kHz 下约 128ms、48kHz 下约 42ms），兼顾低上行延迟与稳定主线程负载
    this.bufferSize = options?.bufferSize ?? 2048;
    this.createAudioContext =
      options?.audioContextFactory ?? getDefaultAudioContextFactory();
    this.getUserMediaImpl = options?.getUserMedia;
  }

  get isActive(): boolean {
    return this.activeCaptureId !== null;
  }

  isReady(captureId: number): boolean {
    const stream = this.captureInstances.get(captureId)?.stream;
    return this.activeCaptureId === captureId && !!stream?.getTracks().some(track =>
      (!track.kind || track.kind === 'audio') && track.readyState !== 'ended'
    );
  }

  async prepare(signal: AbortSignal): Promise<PreparedLiveCapture> {
    const interrupted = () => Object.assign(new Error('麦克风准备已取消。'), { name: 'AbortError' });
    if (signal.aborted) throw interrupted();
    let forward: ((pcm: string) => void) | undefined;
    // start() registers its own capture generation synchronously before waiting
    // for permission. Cancelling this attempt can only retire that generation.
    const acquiring = this.start(pcm => forward?.(pcm));
    const id = this.captureGeneration;
    let rejectPending!: (error: Error) => void;
    const cancelled = new Promise<never>((_, reject) => { rejectPending = reject; });
    const release = async () => {
      signal.removeEventListener('abort', cancel);
      if (!forward) await this.stop(id);
    };
    const cancel = () => {
      rejectPending(interrupted());
      void release();
    };
    const verify = () => {
      if (signal.aborted || id !== this.captureGeneration) throw interrupted();
      if (!this.isReady(id)) {
        throw new AudioBridgeError('MIC_PERMISSION_DENIED', '麦克风没有可用的音轨，请检查设备或改用打字。');
      }
    };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const handle = await Promise.race([acquiring, cancelled]);
      verify();
      return {
        activate: listener => {
          verify();
          forward = listener;
          signal.removeEventListener('abort', cancel);
          return handle;
        },
        release,
      };
    } catch (error) {
      await release();
      throw error;
    }
  }

  get isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  private async teardownInstance(
    inst: MicrophoneCaptureInstance
  ): Promise<void> {
    inst.stopped = true;
    this.captureInstances.delete(inst.captureId);
    if (this.activeCaptureId === inst.captureId) {
      this.activeCaptureId = null;
    }

    if (inst.processor) {
      inst.processor.onaudioprocess = null;
      try {
        inst.processor.disconnect();
      } catch {
        // 忽略重复断开
      }
      inst.processor = null;
    }

    if (inst.sinkGain) {
      try {
        inst.sinkGain.disconnect();
      } catch {
        // 忽略重复断开
      }
      inst.sinkGain = null;
    }

    if (inst.source) {
      try {
        inst.source.disconnect();
      } catch {
        // 忽略重复断开
      }
      inst.source = null;
    }

    if (inst.stream) {
      for (const track of inst.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // 忽略已停止轨道
        }
      }
      inst.stream = null;
    }

    if (inst.ctx) {
      const ctx = inst.ctx;
      inst.ctx = null;
      try {
        await ctx.close();
      } catch {
        // 忽略关闭异常
      }
    }
  }

  private async stopInstance(captureId: number): Promise<void> {
    const inst = this.captureInstances.get(captureId);
    if (!inst) return;
    await this.teardownInstance(inst);
  }

  async start(
    onPcm16Chunk: (pcm16Base64: string) => void
  ): Promise<AudioCaptureHandle> {
    // 显式重置静音标记，避免此前离页触发的 setMuted(true) 导致新一轮通话采集丢弃全部 PCM 帧
    this.muted = false;
    if (this.activeCaptureId !== null) {
      const currentId = this.activeCaptureId;
      return {
        captureId: currentId,
        stop: () => this.stop(currentId),
      };
    }

    const myGen = ++this.captureGeneration;
    const inst: MicrophoneCaptureInstance = {
      captureId: myGen,
      stream: null,
      ctx: null,
      source: null,
      processor: null,
      sinkGain: null,
      stopped: false,
    };
    this.captureInstances.set(myGen, inst);
    const handle: AudioCaptureHandle = {
      captureId: myGen,
      stop: () => this.stop(myGen),
    };

    const getUserMedia =
      this.getUserMediaImpl ??
      (() => {
        const g = globalThis as {
          navigator?: {
            mediaDevices?: {
              getUserMedia?: (
                constraints: Record<string, unknown>
              ) => Promise<WebMediaStreamLike>;
            };
          };
        };
        const fn = g.navigator?.mediaDevices?.getUserMedia;
        if (!fn) {
          this.captureInstances.delete(myGen);
          throw new AudioBridgeError(
            'MIC_PERMISSION_DENIED',
            '当前环境不支持浏览器麦克风采集（需 HTTPS 或 localhost 环境并允许麦克风权限），请切换文字或设备语音模式。'
          );
        }
        return fn.bind(g.navigator!.mediaDevices!);
      })();

    let stream: WebMediaStreamLike;
    try {
      stream = await getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (err) {
      this.captureInstances.delete(myGen);
      if (inst.stopped || myGen !== this.captureGeneration) {
        return handle;
      }
      if (err instanceof AudioBridgeError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        `麦克风权限被拒绝或设备不可用${msg ? `（${msg}）` : ''}，请在浏览器地址栏允许麦克风访问后重试。`
      );
    }

    inst.stream = stream;

    // 迟到的 getUserMedia 授权：若期间已停止本实例或启动了更新一代采集，仅释放本次拿到的 stream 轨道，绝不误停新会话
    if (inst.stopped || myGen !== this.captureGeneration) {
      await this.teardownInstance(inst);
      return handle;
    }

    try {
      const ctx = this.createAudioContext({ sampleRate: PCM_INPUT_SAMPLE_RATE });
      inst.ctx = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (inst.stopped || myGen !== this.captureGeneration) {
        await this.teardownInstance(inst);
        return handle;
      }

      const source = ctx.createMediaStreamSource(stream);
      inst.source = source;
      const processor = ctx.createScriptProcessor(this.bufferSize, 1, 1);
      inst.processor = processor;

      processor.onaudioprocess = (event) => {
        if (
          this.muted ||
          inst.stopped ||
          this.activeCaptureId !== myGen ||
          myGen !== this.captureGeneration
        ) {
          return;
        }
        const inputChannel = event.inputBuffer.getChannelData(0);
        if (inputChannel.length === 0) return;

        const resampled = downsampleTo16kHz(
          inputChannel,
          ctx.sampleRate,
          PCM_INPUT_SAMPLE_RATE
        );
        const pcm16 = float32ToPcm16(resampled);
        const base64 = pcm16ToBase64(pcm16);
        if (base64) {
          onPcm16Chunk(base64);
        }
      };

      source.connect(processor);
      // 通过静音 GainNode(0) 驱动采集图，防止麦克风直通输出引起音频驱动抢占或回声爆音
      if (typeof ctx.createGain === 'function') {
        const zeroGain = ctx.createGain();
        inst.sinkGain = zeroGain;
        zeroGain.gain.value = 0;
        processor.connect(zeroGain);
        zeroGain.connect(ctx.destination);
      } else {
        processor.connect(ctx.destination);
      }
    } catch (err) {
      // teardownInstance 会标记 stopped，必须先区分用户取消和真正的初始化失败。
      const cancelled = inst.stopped || myGen !== this.captureGeneration;
      await this.teardownInstance(inst);
      if (cancelled || myGen !== this.captureGeneration) return handle;
      if (err instanceof AudioBridgeError) throw err;
      const msg = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'AUDIO_UNAVAILABLE',
        `无法初始化浏览器音频采集上下文${msg ? `（${msg}）` : ''}，请检查麦克风权限与设备状态。`
      );
    }

    this.activeCaptureId = myGen;
    return handle;
  }

  async stop(captureId?: number): Promise<void> {
    if (captureId !== undefined) {
      await this.stopInstance(captureId);
      return;
    }

    this.captureGeneration += 1;
    // 使用已有实例的快照，防止等待旧上下文关闭时误清理新会话，并避免重复停止轨道。
    const instances = Array.from(this.captureInstances.values());
    await Promise.all(instances.map(inst => this.teardownInstance(inst)));
  }
}

// ---------------------------------------------------------------------------
// 4. WebPcm24Player：24kHz PCM 流式播放队列（支持 interrupt() 立即清空）
// ---------------------------------------------------------------------------

export interface WebPcm24PlayerOptions {
  sampleRate?: number;
  audioContextFactory?: AudioContextFactory;
  /** 起播抖动缓冲（秒），默认 0.18s，吸收跨境/代理 WebSocket 抖动防止卡顿断续 */
  initialBufferLeadSec?: number;
  /** 发生欠载后自适应扩容上限（秒），默认 0.34s */
  maxJitterLeadSec?: number;
}

const DEFAULT_INITIAL_JITTER_LEAD_SEC = 0.18;
const DEFAULT_MAX_JITTER_LEAD_SEC = 0.34;
const JITTER_UNDERRUN_STEP_SEC = 0.04;
const EDGE_FADE_SAMPLES = 48; // 24kHz 下约 2ms，消除断续起播边界 DC 爆音

export class WebPcm24Player {
  private readonly sampleRate: number;
  private readonly createAudioContext: AudioContextFactory;
  private readonly initialBufferLeadSec: number;
  private readonly maxJitterLeadSec: number;
  private audioContext: WebAudioContextLike | null = null;
  private activeSources = new Set<WebAudioBufferSourceLike>();
  private trackedChunks: Array<{ startTime: number; endTime: number; frames: number }> = [];
  private nextPlayTime = 0;
  private hasScheduledInTurn = false;
  private underrunCount = 0;

  constructor(options?: WebPcm24PlayerOptions) {
    this.sampleRate = options?.sampleRate ?? PCM_OUTPUT_SAMPLE_RATE;
    this.createAudioContext =
      options?.audioContextFactory ?? getDefaultAudioContextFactory();
    this.initialBufferLeadSec =
      options?.initialBufferLeadSec ?? DEFAULT_INITIAL_JITTER_LEAD_SEC;
    this.maxJitterLeadSec =
      options?.maxJitterLeadSec ?? DEFAULT_MAX_JITTER_LEAD_SEC;
  }

  get queuedSourceCount(): number {
    return this.activeSources.size;
  }

  /**
   * 在用户点击手势内提前唤醒 AudioContext，避免首个音频包到达时上下文仍处于 suspended。
   * 仅作最佳努力预热，无 Web Audio 环境（如无头测试）下静默忽略，绝不阻断麦克风采集。
   */
  prime(): void {
    try {
      this.ensureContext();
    } catch {
      // 无 Web Audio 环境时静默跳过预热
    }
  }

  private ensureContext(): WebAudioContextLike {
    if (!this.audioContext) {
      this.audioContext = this.createAudioContext({
        sampleRate: this.sampleRate,
      });
    }
    if (this.audioContext.state === 'suspended') {
      void this.audioContext.resume();
    }
    return this.audioContext;
  }

  enqueue(pcm24Base64: string): void {
    this.enqueueInternal(pcm24Base64, false);
  }

  /**
   * 写入带精确帧进度追踪的 24kHz PCM 音频帧（供 OpenAI Realtime 打断截断与原声归档使用）。
   */
  enqueueTracked(pcm24Base64: string): boolean {
    return this.enqueueInternal(pcm24Base64, true);
  }

  private enqueueInternal(pcm24Base64: string, tracked: boolean): boolean {
    if (!pcm24Base64.trim()) return false;

    const pcm16 = base64ToPcm16(pcm24Base64);
    if (pcm16.length === 0) return false;

    const floats = pcm16ToFloat32(pcm16);
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const isGapOrColdStart = this.nextPlayTime <= now + 0.004;

    if (isGapOrColdStart) {
      if (this.hasScheduledInTurn) {
        this.underrunCount = Math.min(this.underrunCount + 1, 5);
      }
      // 仅在静音起播或欠载恢复边界做 2ms 极短淡入，避免咔哒爆音，同时保持连续帧零失真
      const fadeLen = Math.min(EDGE_FADE_SAMPLES, floats.length);
      for (let i = 0; i < fadeLen; i += 1) {
        floats[i] = floats[i]! * (i / fadeLen);
      }
    }

    const audioBuffer = ctx.createBuffer(1, floats.length, this.sampleRate);
    audioBuffer.getChannelData(0).set(floats);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const leadSec = Math.min(
      this.maxJitterLeadSec,
      this.initialBufferLeadSec + this.underrunCount * JITTER_UNDERRUN_STEP_SEC
    );
    const startAt = isGapOrColdStart ? now + leadSec : this.nextPlayTime;
    const durationSec = floats.length / this.sampleRate;
    const endAt = startAt + durationSec;
    this.nextPlayTime = endAt;
    this.hasScheduledInTurn = true;
    if (tracked) {
      this.trackedChunks.push({
        startTime: startAt,
        endTime: endAt,
        frames: pcm16.length,
      });
    }

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.hasScheduledInTurn = false;
        this.underrunCount = 0;
      }
      try {
        source.disconnect();
      } catch {
        // 忽略断开异常
      }
    };

    source.start(startAt);
    return true;
  }

  /**
   * 计算自上次 interrupt 以来用户实际听到的 24kHz PCM 帧数并立即清空播放队列。
   */
  interruptAndGetPlayedFrames(): number {
    const now = this.audioContext ? this.audioContext.currentTime : 0;
    let playedFrames = 0;
    for (const chunk of this.trackedChunks) {
      if (now >= chunk.endTime) {
        playedFrames += chunk.frames;
      } else if (now > chunk.startTime && chunk.endTime > chunk.startTime) {
        const ratio = Math.min(
          1,
          Math.max(0, (now - chunk.startTime) / (chunk.endTime - chunk.startTime))
        );
        playedFrames += Math.floor(ratio * chunk.frames);
      }
    }
    this.interrupt();
    return playedFrames;
  }

  /**
   * 立即中断并清空所有正在播放或排队的 24kHz PCM 音频帧（用于随时打断 AI）。
   */
  interrupt(): void {
    for (const source of this.activeSources) {
      source.onended = null;
      try {
        source.stop(0);
      } catch {
        // 忽略已结束节点的 stop 异常
      }
      try {
        source.disconnect();
      } catch {
        // 忽略已断开节点
      }
    }
    this.activeSources.clear();
    this.trackedChunks = [];
    this.hasScheduledInTurn = false;
    this.underrunCount = 0;
    this.nextPlayTime = this.audioContext ? this.audioContext.currentTime : 0;
  }

  async close(): Promise<void> {
    this.interrupt();
    if (this.audioContext) {
      const ctx = this.audioContext;
      this.audioContext = null;
      try {
        await ctx.close();
      } catch {
        // 忽略关闭异常
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 5. WebAudioBridge 门面：同时编排采集与播放
// ---------------------------------------------------------------------------

export class WebAudioBridge implements AudioBridge {
  readonly supportsPcmStreaming = true;
  readonly supportsTrackedPcmPlayback = true;
  readonly microphone: WebMicrophoneCapture;
  readonly player: WebPcm24Player;

  constructor(options?: {
    microphone?: WebMicrophoneCaptureOptions;
    player?: WebPcm24PlayerOptions;
  }) {
    this.microphone = new WebMicrophoneCapture(options?.microphone);
    this.player = new WebPcm24Player(options?.player);
  }

  prepareLiveCapture(signal: AbortSignal): Promise<PreparedLiveCapture> {
    this.player.prime();
    return this.microphone.prepare(signal);
  }

  async startCapture(
    onPcm16Chunk: (pcm16Base64: string) => void
  ): Promise<AudioCaptureHandle> {
    this.player.prime();
    this.microphone.setMuted(false);
    return await this.microphone.start(onPcm16Chunk);
  }

  async stopCapture(options?: {
    commit?: boolean;
    captureId?: number;
  }): Promise<void> {
    await this.microphone.stop(options?.captureId);
  }

  setMuted(muted: boolean): void {
    this.microphone.setMuted(muted);
  }

  playAudioChunk(pcm24Base64: string): void {
    this.player.enqueue(pcm24Base64);
  }

  playTrackedAudioChunk(pcm24Base64: string): boolean {
    return this.player.enqueueTracked(pcm24Base64);
  }

  interruptPlayback(): void {
    this.player.interrupt();
  }

  interruptPlaybackAndGetFrames(): number | null {
    return this.player.interruptAndGetPlayedFrames();
  }

  async close(): Promise<void> {
    await Promise.all([this.microphone.stop(), this.player.close()]);
  }
}
