/**
 * 晴语（LumiTalk）v2.1 原生手机端音频桥接层（NativeAudioBridge）
 *
 * 通过 `src/platform/nativeModules.ts` 动态加载已安装的 `expo-audio` 与 `expo-speech`
 * （Web 端由 `nativeModules.web.ts` 返回 null，确保 Expo Web 零报错打包）：
 * - 麦克风权限请求（拒绝或不可用时抛出 `AudioBridgeError('MIC_PERMISSION_DENIED', ...)`）
 * - 原生录音启动 / 停止，读取录制音频并转 Base64 交给 `sendAudioChunk` + `commitUtterance`
 * - 原生双工模块连续上传 16kHz PCM，单个播放器顺序播放 24kHz 回复，支持中途打断
 * - `interruptPlayback()` 即时打断与 `close()` 安全释放资源
 */

import { callOutput } from './callOutput';
import type { VoiceAudioMimeType } from '../../domain/types';
import { loadLivePcm, type LivePcmModule } from '../../platform/livePcm';
import {
  tryLoadNativeAudio,
  tryLoadNativeSpeech,
  type ExpoAudioModuleLike,
  type ExpoAudioPlayerLike,
  type ExpoAudioRecorderLike,
  type ExpoSpeechModuleLike,
} from '../../platform/nativeModules';
import {
  AudioBridgeError,
  base64ToBytes,
  bytesToBase64,
  createWavFromPcm16Base64,
  PCM_OUTPUT_SAMPLE_RATE,
  type AudioBridge,
  type AudioCaptureHandle,
} from './webAudioBridge';

let nextLiveId = 0;

export interface NativeAudioBridgeOptions {
  pcmModule?: LivePcmModule | null;
  audioModule?: ExpoAudioModuleLike | null;
  speechModule?: ExpoSpeechModuleLike | null;
  /** 将本地录制文件 URI 读取为 Base64 字符串（测试可注入替代实现） */
  readUriAsBase64?: (uri: string) => Promise<string>;
  /** 当停止录音并输出音频块后触发整段提交（例如绑定 handle.commitUtterance） */
  onUtteranceCommitted?: () => Promise<void> | void;
  recordingOptions?: Record<string, unknown>;
  language?: string;
  rate?: number;
}

async function defaultReadUriAsBase64(uri: string): Promise<string> {
  const response = await fetch(uri);
  if (!response.ok) {
    throw new AudioBridgeError(
      'RECORDING_ERROR',
      `读取原生录音文件失败（HTTP ${response.status}）`
    );
  }
  const buffer = await response.arrayBuffer();
  return bytesToBase64(new Uint8Array(buffer));
}

/**
 * 根据二进制魔数识别真实音频容器格式（优先于扩展名，避免把 M4A/WAV/AAC 误判为裸 PCM）。
 */
export function detectAudioMimeFromBytes(
  bytes: Uint8Array
): VoiceAudioMimeType | null {
  if (bytes.length >= 12) {
    // RIFF....WAVE -> audio/wav
    if (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x41 &&
      bytes[10] === 0x56 &&
      bytes[11] === 0x45
    ) {
      return 'audio/wav';
    }
  }

  if (bytes.length >= 8) {
    // ISO BMFF (MP4 / M4A): offset 4 == "ftyp"
    if (
      bytes[4] === 0x66 &&
      bytes[5] === 0x74 &&
      bytes[6] === 0x79 &&
      bytes[7] === 0x70
    ) {
      return 'audio/mp4';
    }
  }

  if (bytes.length >= 4) {
    // EBML / WebM: 1A 45 DF A3
    if (
      bytes[0] === 0x1a &&
      bytes[1] === 0x45 &&
      bytes[2] === 0xdf &&
      bytes[3] === 0xa3
    ) {
      return 'audio/webm';
    }
  }

  if (bytes.length >= 3) {
    // MP3 ID3 tag: "ID3"
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
      return 'audio/mpeg';
    }
  }

  if (bytes.length >= 2) {
    // ADTS AAC syncword: 0xFFF with layer bits == 00
    if (bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0) {
      return 'audio/aac';
    }
  }

  return null;
}

/**
 * 根据文件 URI / 扩展名推断音频 MIME 类型。
 */
export function detectAudioMimeFromUri(
  uriOrExt?: string | null
): VoiceAudioMimeType | null {
  if (!uriOrExt) return null;
  const cleaned = uriOrExt.split(/[?#]/)[0]?.trim().toLowerCase() ?? '';
  if (cleaned.endsWith('.m4a') || cleaned.endsWith('.mp4')) {
    return 'audio/mp4';
  }
  if (cleaned.endsWith('.aac')) {
    return 'audio/aac';
  }
  if (cleaned.endsWith('.wav') || cleaned.endsWith('.wave')) {
    return 'audio/wav';
  }
  if (cleaned.endsWith('.webm')) {
    return 'audio/webm';
  }
  if (cleaned.endsWith('.mp3')) {
    return 'audio/mpeg';
  }
  if (cleaned.endsWith('.pcm') || cleaned.endsWith('.raw')) {
    return 'audio/pcm';
  }
  return null;
}

/**
 * 结合二进制魔数与文件扩展名综合识别原生录音的真实 MIME 类型。
 */
export function detectNativeAudioMimeType(
  base64: string,
  uri?: string | null,
  fallbackExtension?: string | null
): VoiceAudioMimeType {
  try {
    const bytes = base64ToBytes(base64);
    const byMagic = detectAudioMimeFromBytes(bytes);
    if (byMagic) return byMagic;
  } catch {
    // ignore malformed mock base64 in tests and fall back to URI extension
  }

  const byUri = detectAudioMimeFromUri(uri);
  if (byUri) return byUri;

  const byPreset = detectAudioMimeFromUri(fallbackExtension);
  if (byPreset) return byPreset;

  return 'audio/pcm';
}

const DEFAULT_NATIVE_RECORDING_OPTIONS: Record<string, unknown> = {
  extension: '.m4a',
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 64_000,
};

export type NativeAudioChunkCallback = (
  audioBase64: string,
  mimeType?: VoiceAudioMimeType
) => void;

export class NativeAudioBridge implements AudioBridge {
  private readonly pcm: LivePcmModule | null;
  private liveId = 0;
  private liveListeners: { remove(): void }[] = [];

  get supportsPcmStreaming(): boolean {
    return this.pcm !== null;
  }

  get supportsTrackedPcmPlayback(): boolean {
    return Boolean(this.pcm?.enqueueTracked && this.pcm.interruptAndGetPlayedFrames);
  }

  private readonly injectedAudioModule?: ExpoAudioModuleLike | null;
  private readonly injectedSpeechModule?: ExpoSpeechModuleLike | null;
  private readonly readUriAsBase64: (uri: string) => Promise<string>;
  private readonly customRecordingOptions?: Record<string, unknown>;
  private readonly language: string;
  private readonly rate: number;

  private onUtteranceCommitted?: () => Promise<void> | void;
  private onAudioChunkCallback: NativeAudioChunkCallback | null = null;
  private onCommitCallback: (() => Promise<void> | void) | null = null;
  private lastAudioChunkCallback: NativeAudioChunkCallback | null = null;
  private lastCommitCallback: (() => Promise<void> | void) | null = null;
  private activeRecordingExtension: string | null = null;
  private lastMimeType: VoiceAudioMimeType | null = null;
  private recorder: ExpoAudioRecorderLike | null = null;
  private activePlayers = new Set<ExpoAudioPlayerLike>();
  private readonly fallbackAudioQueue: string[] = [];
  private fallbackPlaying = false;
  private fallbackCurrentPlayer: ExpoAudioPlayerLike | null = null;
  private fallbackCurrentSub: { remove?: () => void } | null = null;
  private fallbackCurrentTimer: ReturnType<typeof setTimeout> | null = null;
  private fallbackEpoch = 0;
  private muted = false;
  private recording = false;
  private captureGeneration = 0;

  constructor(options: NativeAudioBridgeOptions = {}) {
    this.pcm = options.pcmModule === undefined ? loadLivePcm() : options.pcmModule;
    this.injectedAudioModule = options.audioModule;
    this.injectedSpeechModule = options.speechModule;
    this.readUriAsBase64 = options.readUriAsBase64 ?? defaultReadUriAsBase64;
    this.onUtteranceCommitted = options.onUtteranceCommitted;
    this.customRecordingOptions = options.recordingOptions;
    this.language = options.language ?? 'zh-CN';
    this.rate = options.rate ?? 1.0;
  }

  get isRecording(): boolean {
    return this.recording;
  }

  get isMuted(): boolean {
    return this.muted;
  }

  get lastCapturedMimeType(): VoiceAudioMimeType | null {
    return this.lastMimeType;
  }

  bindUtteranceCommit(cb: (() => Promise<void> | void) | null): void {
    this.onUtteranceCommitted = cb ?? undefined;
  }

  private resolveAudioModule(): ExpoAudioModuleLike | null {
    if (this.injectedAudioModule !== undefined) {
      return this.injectedAudioModule;
    }
    return tryLoadNativeAudio();
  }

  private resolveSpeechModule(): ExpoSpeechModuleLike | null {
    if (this.injectedSpeechModule !== undefined) {
      return this.injectedSpeechModule;
    }
    return tryLoadNativeSpeech();
  }

  async requestPermission(preflighted = false): Promise<void> {
    const audioMod = this.resolveAudioModule();
    if (!audioMod) {
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        '当前原生环境未检测到可用的 expo-audio 录音模块，无法获取麦克风权限。'
      );
    }

    let granted = false;
    try {
      // Android 即使已经授权也可能短暂启动权限 Activity，系统会暂停正在建立的通话。
      // 实时通话已在联网前请求过权限，此处仅复核，切勿再唤起系统窗口。
      const current = audioMod.getRecordingPermissionsAsync
        ? await audioMod.getRecordingPermissionsAsync()
        : undefined;
      granted = current?.granted === true;
      if (!granted && (!preflighted || !audioMod.getRecordingPermissionsAsync)) {
        granted = (await audioMod.requestRecordingPermissionsAsync())?.granted === true;
      }
    } catch (err) {
      const detail = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        `请求麦克风权限失败${detail ? `（${detail}）` : ''}，请在系统设置中开启晴语的麦克风权限。`
      );
    }

    if (!granted) {
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        '麦克风录音权限被拒绝，请在系统设置中允许晴语访问麦克风后重试。'
      );
    }
  }

  private detachLiveListeners(): void {
    for (const listener of this.liveListeners.splice(0)) listener.remove();
  }

  private async closeLive(id: number): Promise<void> {
    if (!this.pcm || !id) return;
    callOutput.clear(id);
    if (this.liveId === id) {
      this.liveId = 0;
      this.recording = false;
      this.detachLiveListeners();
    }
    await this.pcm.close(id).catch(() => undefined);
  }

  async startLiveCapture(
    forward: (pcm16: string) => void,
    onFailure: (message: string) => void
  ): Promise<AudioCaptureHandle | void> {
    const pcm = this.pcm;
    if (!pcm) throw new AudioBridgeError('AUDIO_UNAVAILABLE', '当前安装包不支持实时通话，请更新晴语。');
    const generation = ++this.captureGeneration;
    await this.requestPermission(true);
    if (generation !== this.captureGeneration || this.muted) return;
    const id = ++nextLiveId;
    callOutput.clear(this.liveId);
    this.detachLiveListeners();
    this.liveId = id;
    this.recording = true;
    const stop = async () => {
      if (this.liveId === id && generation === this.captureGeneration) {
        await this.stopCapture({ captureId: id, commit: false });
      }
    };
    try {
      if (pcm.setSpeaker) {
        callOutput.attach(id, async (enabled) => this.liveId === id && pcm.setSpeaker!(id, enabled));
        this.liveListeners.push(pcm.addListener('onOutputChange', (event) => {
          if (this.liveId === id && event.id === id) callOutput.confirm(id, event.data);
        }));
      }
      this.liveListeners.push(pcm.addListener('onPcm', (frame) => {
        if (frame.id !== id || this.liveId !== id || !this.recording || this.muted ||
            generation !== this.captureGeneration || !frame.data) return;
        this.lastMimeType = 'audio/pcm';
        forward(frame.data);
      }));
      this.liveListeners.push(pcm.addListener('onAudioFailure', (event) => {
        if (this.liveId !== id || event.id !== id) return;
        this.captureGeneration++;
        void this.closeLive(id);
        onFailure(event.code === 'BACKGROUND' ? '已退出前台，通话已结束。' :
          event.code === 'INTERRUPTED' ? '系统中断了通话，麦克风已关闭。方便时可以重新拨打。' :
          event.code === 'PLAYBACK' ? '扬声器无法播放，请检查音频设备后重新拨打。' :
          '收音被中断，请检查麦克风后重新拨打。');
      }));
      await pcm.startInput(id);
    } catch {
      await this.closeLive(id);
      if (generation !== this.captureGeneration) return;
      throw new AudioBridgeError('RECORDING_ERROR', '无法开启实时通话，请检查麦克风权限或关闭正在占用音频的应用。');
    }
    if (this.liveId !== id || generation !== this.captureGeneration || this.muted) {
      this.recording = false;
      if (this.liveId !== id) await this.closeLive(id);
      else await pcm.stopInput(id).catch(() => undefined);
      return;
    }
    return { captureId: id, stop };
  }

  async startCapture(
    onAudioChunk: NativeAudioChunkCallback,
    onCommit?: () => Promise<void> | void
  ): Promise<void> {
    if (this.recording) return;
    if (this.liveId) await this.closeLive(this.liveId);

    // 清理可能残留的上轮录音实例，确保第二轮起可以干净重启录音
    if (this.recorder) {
      const stale = this.recorder;
      this.recorder = null;
      try {
        await stale.stop();
      } catch {
        // ignore stale recorder stop error
      }
      try {
        stale.release?.();
      } catch {
        // ignore stale recorder release error
      }
    }

    const myGen = ++this.captureGeneration;

    try {
      await this.requestPermission();
    } catch (err) {
      if (myGen !== this.captureGeneration) {
        return;
      }
      throw err;
    }

    // 迟到的权限返回：若期间已调用 stopCapture/close，直接退出绝不启动录音器
    if (myGen !== this.captureGeneration) {
      return;
    }

    const audioMod = this.resolveAudioModule();
    if (!audioMod) {
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        '原生音频模块不可用，无法启动录音。'
      );
    }

    const RecorderCtor = audioMod.AudioModule?.AudioRecorder;
    if (typeof RecorderCtor !== 'function') {
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        '当前设备未提供原生 AudioRecorder 实现，请检查 expo-audio 配置。'
      );
    }

    const preset =
      this.customRecordingOptions ??
      audioMod.RecordingPresets?.HIGH_QUALITY ??
      DEFAULT_NATIVE_RECORDING_OPTIONS;
    const presetExt =
      typeof (preset as Record<string, unknown>)?.extension === 'string'
        ? String((preset as Record<string, unknown>).extension)
        : '.m4a';

    const restorePlaybackMode = async () => {
      if (typeof audioMod.setAudioModeAsync === 'function') {
        try {
          await audioMod.setAudioModeAsync({
            allowsRecording: false,
            playsInSilentMode: true,
          });
        } catch {
          // ignore
        }
      }
    };

    let preparedRecorder: ExpoAudioRecorderLike | null = null;
    try {
      if (typeof audioMod.setAudioModeAsync === 'function') {
        await audioMod.setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
      }

      if (myGen !== this.captureGeneration) {
        await restorePlaybackMode();
        return;
      }

      const recorder = new RecorderCtor(preset);
      preparedRecorder = recorder;
      await recorder.prepareToRecordAsync(preset);

      if (myGen !== this.captureGeneration) {
        try {
          await recorder.stop();
        } catch {
          // ignore stale prepared recorder cleanup error
        }
        try {
          recorder.release?.();
        } catch {
          // ignore
        }
        await restorePlaybackMode();
        return;
      }

      recorder.record();

      this.recorder = recorder;
      this.activeRecordingExtension = presetExt;
      this.onAudioChunkCallback = onAudioChunk;
      this.onCommitCallback = onCommit ?? null;
      this.lastAudioChunkCallback = onAudioChunk;
      this.lastCommitCallback = onCommit ?? null;
      this.recording = true;
    } catch (err) {
      if (preparedRecorder) {
        try {
          await preparedRecorder.stop();
        } catch {
          // ignore
        }
        try {
          preparedRecorder.release?.();
        } catch {
          // ignore
        }
      }
      this.recorder = null;
      this.recording = false;
      this.activeRecordingExtension = null;
      await restorePlaybackMode();
      if (myGen !== this.captureGeneration) {
        return;
      }
      if (err instanceof AudioBridgeError) {
        throw err;
      }
      const detail = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'RECORDING_ERROR',
        `启动原生录音失败${detail ? `（${detail}）` : ''}，请稍后重试。`
      );
    }
  }

  /**
   * 干净重启下一轮录音（先释放任何残留录制实例，再以新回调或上次注册的回调重启）。
   */
  async restartCapture(
    onAudioChunk?: NativeAudioChunkCallback,
    onCommit?: () => Promise<void> | void
  ): Promise<void> {
    const chunkCb = onAudioChunk ?? this.lastAudioChunkCallback;
    const commitCb = onCommit ?? this.lastCommitCallback ?? undefined;

    if (this.recording || this.recorder) {
      await this.stopCapture({ commit: false });
    }

    if (!chunkCb) {
      throw new AudioBridgeError(
        'RECORDING_ERROR',
        '无法重启原生录音：缺少有效的音频分片回调函数。'
      );
    }

    await this.startCapture(chunkCb, commitCb);
  }

  /**
   * 停止原生录音并读取音频转 Base64，识别真实 MIME 类型后交给 `onAudioChunk(base64, mimeType)` 并触发 `commitUtterance` 回调。
   */
  async stopCapture(options?: { commit?: boolean; captureId?: number }): Promise<string | null> {
    if (options?.captureId !== undefined && options.captureId !== this.liveId) return null;
    this.captureGeneration += 1;
    if (this.liveId && this.pcm) {
      this.recording = false;
      await this.pcm.stopInput(this.liveId);
      return null;
    }
    const activeRecorder = this.recorder;
    const chunkCb = this.onAudioChunkCallback;
    const commitCb = this.onCommitCallback;
    const presetExt = this.activeRecordingExtension;

    // 立即清空状态引用，确保即便后续回调中立刻重入 startCapture / restartCapture 也不会残留旧实例
    this.recorder = null;
    this.recording = false;
    this.activeRecordingExtension = null;
    this.onAudioChunkCallback = null;
    this.onCommitCallback = null;

    if (!activeRecorder) {
      return null;
    }

    try {
      await activeRecorder.stop();
    } catch {
      // 忽略已停止录音器异常
    }

    const shouldCommit = options?.commit !== false;
    const uri = activeRecorder.uri;
    try {
      activeRecorder.release?.();
    } catch {
      // ignore recorder release error
    }
    if (!shouldCommit || this.muted || !uri) {
      return null;
    }

    const base64 = (await this.readUriAsBase64(uri)).trim();
    if (!base64) {
      return null;
    }

    const mimeType = detectNativeAudioMimeType(base64, uri, presetExt);
    this.lastMimeType = mimeType;

    chunkCb?.(base64, mimeType);
    if (commitCb) {
      await commitCb();
    } else if (this.onUtteranceCommitted) {
      await this.onUtteranceCommitted();
    }

    return base64;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted && this.recorder && typeof this.recorder.pause === 'function') {
      try {
        this.recorder.pause();
      } catch {
        // 忽略暂停异常
      }
    }
  }

  private clearFallbackPlayerTimers(): void {
    if (this.fallbackCurrentTimer !== null) {
      clearTimeout(this.fallbackCurrentTimer);
      this.fallbackCurrentTimer = null;
    }
    try {
      this.fallbackCurrentSub?.remove?.();
    } catch {
      // ignore
    }
    this.fallbackCurrentSub = null;
  }

  private pumpFallbackAudioQueue(): void {
    if (this.fallbackPlaying) return;
    const nextChunk = this.fallbackAudioQueue.shift();
    if (!nextChunk) return;

    const audioMod = this.resolveAudioModule();
    if (!audioMod || typeof audioMod.createAudioPlayer !== 'function') {
      this.fallbackAudioQueue.length = 0;
      return;
    }

    this.fallbackPlaying = true;
    const epoch = this.fallbackEpoch;

    try {
      const pcmBytes = base64ToBytes(nextChunk);
      const estimatedMs = Math.max(
        60,
        Math.min(
          30_000,
          Math.ceil((pcmBytes.byteLength / (PCM_OUTPUT_SAMPLE_RATE * 2)) * 1000) + 120
        )
      );
      const wavBase64 = createWavFromPcm16Base64(
        nextChunk,
        PCM_OUTPUT_SAMPLE_RATE
      );
      const player = audioMod.createAudioPlayer(
        `data:audio/wav;base64,${wavBase64}`
      );
      this.activePlayers.add(player);
      this.fallbackCurrentPlayer = player;

      let finished = false;
      const finishChunk = () => {
        if (finished) return;
        finished = true;
        this.clearFallbackPlayerTimers();
        this.activePlayers.delete(player);
        if (this.fallbackCurrentPlayer === player) {
          this.fallbackCurrentPlayer = null;
        }
        try {
          player.pause();
        } catch {
          // ignore
        }
        try {
          player.remove();
        } catch {
          // ignore
        }
        if (epoch !== this.fallbackEpoch) return;
        this.fallbackPlaying = false;
        this.pumpFallbackAudioQueue();
      };

      const playerWithEvents = player as ExpoAudioPlayerLike & {
        addListener?: (
          eventName: string,
          listener: (status: { didJustFinish?: boolean; error?: unknown }) => void
        ) => { remove?: () => void };
      };
      if (typeof playerWithEvents.addListener === 'function') {
        try {
          this.fallbackCurrentSub = playerWithEvents.addListener(
            'playbackStatusUpdate',
            (status) => {
              if (status?.didJustFinish === true || Boolean(status?.error)) {
                finishChunk();
              }
            }
          );
        } catch {
          // fall back to estimated duration timer
        }
      }
      this.fallbackCurrentTimer = setTimeout(finishChunk, estimatedMs);
      player.play();
    } catch {
      this.clearFallbackPlayerTimers();
      this.fallbackCurrentPlayer = null;
      if (epoch === this.fallbackEpoch) {
        this.fallbackPlaying = false;
        this.pumpFallbackAudioQueue();
      }
    }
  }

  playAudioChunk(pcm24Base64: string): void {
    const trimmed = pcm24Base64.trim();
    if (!trimmed) return;
    if (this.liveId && this.pcm) {
      this.pcm.enqueue(this.liveId, trimmed);
      return;
    }

    const audioMod = this.resolveAudioModule();
    if (!audioMod || typeof audioMod.createAudioPlayer !== 'function') {
      return;
    }

    if (this.fallbackAudioQueue.length >= 64) {
      this.fallbackAudioQueue.shift();
    }
    this.fallbackAudioQueue.push(trimmed);
    this.pumpFallbackAudioQueue();
  }

  playTrackedAudioChunk(pcm24Base64: string): boolean {
    if (!this.liveId || !this.pcm?.enqueueTracked) return false;
    return this.pcm.enqueueTracked(this.liveId, pcm24Base64);
  }

  async speakText(text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;

    const speechMod = this.resolveSpeechModule();
    if (!speechMod) return;

    try {
      await speechMod.stop();
      speechMod.speak(trimmed, {
        language: this.language,
        rate: this.rate,
      });
    } catch {
      // 静默降级，避免阻塞交互
    }
  }

  interruptPlayback(): void {
    if (this.liveId) this.pcm?.interrupt(this.liveId);
    this.stopFallbackPlayback();
  }

  interruptPlaybackAndGetFrames(): number | null {
    const played = this.liveId && this.pcm?.interruptAndGetPlayedFrames
      ? this.pcm.interruptAndGetPlayedFrames(this.liveId)
      : null;
    this.stopFallbackPlayback();
    return played !== null && played >= 0 ? played : null;
  }

  private stopFallbackPlayback(): void {
    this.fallbackEpoch += 1;
    this.fallbackAudioQueue.length = 0;
    this.fallbackPlaying = false;
    this.fallbackCurrentPlayer = null;
    this.clearFallbackPlayerTimers();
    for (const player of this.activePlayers) {
      try {
        player.pause();
      } catch {
        // ignore
      }
      try {
        player.remove();
      } catch {
        // ignore
      }
    }
    this.activePlayers.clear();

    const speechMod = this.resolveSpeechModule();
    if (speechMod) {
      try {
        void speechMod.stop();
      } catch {
        // ignore
      }
    }
  }

  async close(): Promise<void> {
    const id = this.liveId;
    this.interruptPlayback();
    if (id) {
      this.captureGeneration++;
      await this.closeLive(id);
      return;
    }
    await this.stopCapture({ commit: false });

    const audioMod = this.resolveAudioModule();
    if (audioMod && typeof audioMod.setAudioModeAsync === 'function') {
      try {
        await audioMod.setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
        });
      } catch {
        // ignore
      }
    }
  }
}
