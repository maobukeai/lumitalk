/**
 * 晴语（LumiTalk）Web 端「按住说话」真实麦克风录音、实时语音转写与原声回放引擎。
 *
 * - 严禁导入 `./voiceClipRecorder`，共享类型全部来自 `./voiceClipRecorderShared`；
 * - 录音：真实 `navigator.mediaDevices.getUserMedia({ audio: true })` + `MediaRecorder`
 *   （优先 `audio/webm;codecs=opus` → `audio/webm` → `audio/mp4`）；
 * - 实时转写：浏览器支持 `SpeechRecognition || webkitSpeechRecognition` 时同步开启中文实时识别；
 * - 持久化回放：`< 512KB` 自动编码为 `data:audio/...;base64,...` 供 IndexedDB 刷新后回放，更大则用 `URL.createObjectURL`；
 * - 回放与重听：`HTMLAudioElement` 互斥回放用户录音，`window.speechSynthesis` 重听教练回复。
 */

import {
  AudioBridgeError,
  bytesToBase64,
} from '../infrastructure/voice/webAudioBridge';
import {
  invokeDesktop,
  isTauriDesktop,
  toDesktopMediaUrl,
} from './desktopRuntime';
import {
  getRuntimeSpeechPreferences,
  speakCleanChunkedText,
  stopCleanSpeech,
  type TtsVoiceCandidate,
} from './ttsEngine';
import {
  computeClipDurationSec,
  IDB_AUDIO_CLIP_SCHEME,
  IDB_AUDIO_CLIPS_DB_NAME,
  IDB_AUDIO_CLIPS_STORE_NAME,
  MAX_INLINE_AUDIO_BYTES,
  replaySource,
  REPLAY_UNAVAILABLE,
  normalizeClipMimeType,
  type PlayAudioOptions,
  type RecordedVoiceClip,
  type SpeakCoachOptions,
  type SpeechRecognitionCapability,
  type SpeechRecognitionCapabilityMode,
  type StartHoldRecordingOptions,
  type VoiceClipRecorderController,
  type VoiceClipRecorderWithCapability,
} from './voiceClipRecorderShared';

export {
  computeClipDurationSec,
  IDB_AUDIO_CLIP_SCHEME,
  IDB_AUDIO_CLIPS_DB_NAME,
  IDB_AUDIO_CLIPS_STORE_NAME,
  MAX_INLINE_AUDIO_BYTES,
  normalizeClipMimeType,
  type PlayAudioOptions,
  type RecordedVoiceClip,
  type SpeakCoachOptions,
  type SpeechRecognitionCapability,
  type SpeechRecognitionCapabilityMode,
  type StartHoldRecordingOptions,
  type VoiceClipRecorderController,
  type VoiceClipRecorderWithCapability,
};

interface WebMediaTrackLike {
  stop(): void;
}

interface WebMediaStreamLike {
  getTracks(): WebMediaTrackLike[];
}

interface WebBlobLike {
  readonly size: number;
  readonly type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface WebMediaRecorderEventLike {
  data?: WebBlobLike | null;
}

export interface WebMediaRecorderLike {
  readonly state: string;
  readonly mimeType?: string;
  ondataavailable: ((event: WebMediaRecorderEventLike) => void) | null;
  onstop: (() => void) | null;
  onerror: ((event?: unknown) => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

export interface WebMediaRecorderCtorLike {
  new (
    stream: WebMediaStreamLike,
    options?: { mimeType?: string }
  ): WebMediaRecorderLike;
  isTypeSupported?: (mimeType: string) => boolean;
}

interface WebSpeechResultAlternativeLike {
  readonly transcript?: string;
}

interface WebSpeechResultLike {
  readonly isFinal?: boolean;
  readonly length: number;
  [index: number]: WebSpeechResultAlternativeLike | undefined;
}

interface WebSpeechResultEventLike {
  readonly results: {
    readonly length: number;
    [index: number]: WebSpeechResultLike | undefined;
  };
}

export interface WebSpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult: ((event: WebSpeechResultEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export interface WebAudioElementLike {
  currentTime: number;
  onended: (() => void) | null;
  onerror: ((event?: unknown) => void) | null;
  play(): Promise<void> | void;
  pause(): void;
}

interface WebSpeechUtteranceLike {
  lang: string;
  rate: number;
  pitch: number;
  voice?: unknown;
  onend: (() => void) | null;
  onerror: ((event?: unknown) => void) | null;
}

interface WebSpeechSynthesisLike {
  cancel(): void;
  speak(utterance: WebSpeechUtteranceLike): void;
  getVoices?: () => readonly TtsVoiceCandidate[];
}

export interface StoredWebAudioClipRecord {
  id: string;
  bytes?: Uint8Array | ArrayBuffer;
  blob?: Blob;
  mimeType: string;
  durationSec: number;
  createdAt: string;
}

export interface WebVoiceClipRecorderDeps {
  getUserMedia?: (constraints: {
    audio: boolean;
  }) => Promise<WebMediaStreamLike>;
  MediaRecorderCtor?: WebMediaRecorderCtorLike | null;
  SpeechRecognitionCtor?: (new () => WebSpeechRecognitionLike) | null;
  AudioCtor?: (new (src?: string) => WebAudioElementLike) | null;
  speechSynthesis?: WebSpeechSynthesisLike | null;
  SpeechSynthesisUtteranceCtor?:
    | (new (text: string) => WebSpeechUtteranceLike)
    | null;
  createObjectURL?: ((blob: Blob) => string) | null;
  revokeObjectURL?: ((url: string) => void) | null;
  indexedDB?: IDBFactory | null;
  clipIdGenerator?: () => string;
  now?: () => number;
}

const PREFERRED_WEB_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
] as const;

function resolvePreferredMimeType(
  RecorderCtor: WebMediaRecorderCtorLike
): string | undefined {
  if (typeof RecorderCtor.isTypeSupported !== 'function') {
    return undefined;
  }
  for (const candidate of PREFERRED_WEB_MIME_TYPES) {
    try {
      if (RecorderCtor.isTypeSupported(candidate)) {
        return candidate;
      }
    } catch {
      // 忽略个别浏览器对特定编码串的异常
    }
  }
  return undefined;
}

async function readChunksToBytes(chunks: readonly WebBlobLike[]): Promise<Uint8Array> {
  if (chunks.length === 0) return new Uint8Array(0);
  const parts: Uint8Array[] = [];
  let total = 0;
  for (const chunk of chunks) {
    if (!chunk || chunk.size <= 0) continue;
    const buf = await chunk.arrayBuffer();
    const arr = new Uint8Array(buf);
    parts.push(arr);
    total += arr.byteLength;
  }
  if (parts.length === 0) return new Uint8Array(0);
  if (parts.length === 1) return parts[0]!;
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return merged;
}

function openWebAudioClipsDb(idbFactory: IDBFactory): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = idbFactory.open(IDB_AUDIO_CLIPS_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_AUDIO_CLIPS_STORE_NAME)) {
        db.createObjectStore(IDB_AUDIO_CLIPS_STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error('打开 IndexedDB 音频库失败'));
  });
}

export async function saveWebAudioClipToIndexedDb(
  idbFactory: IDBFactory,
  record: StoredWebAudioClipRecord
): Promise<void> {
  const db = await openWebAudioClipsDb(idbFactory);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_AUDIO_CLIPS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_AUDIO_CLIPS_STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () =>
        reject(tx.error ?? new Error('写入 IndexedDB 音频记录失败'));
      tx.onabort = () =>
        reject(tx.error ?? new Error('写入 IndexedDB 音频事务被中止'));
    });
  } finally {
    try {
      db.close();
    } catch {
      // ignore close error
    }
  }
}

export async function loadWebAudioClipFromIndexedDb(
  idbFactory: IDBFactory,
  clipId: string
): Promise<StoredWebAudioClipRecord | null> {
  const db = await openWebAudioClipsDb(idbFactory);
  try {
    return await new Promise<StoredWebAudioClipRecord | null>(
      (resolve, reject) => {
        const tx = db.transaction(IDB_AUDIO_CLIPS_STORE_NAME, 'readonly');
        const store = tx.objectStore(IDB_AUDIO_CLIPS_STORE_NAME);
        const req = store.get(clipId);
        req.onsuccess = () => {
          resolve((req.result as StoredWebAudioClipRecord | undefined) ?? null);
        };
        req.onerror = () =>
          reject(req.error ?? new Error('读取 IndexedDB 音频记录失败'));
      }
    );
  } finally {
    try {
      db.close();
    } catch {
      // ignore close error
    }
  }
}

function releaseMediaStream(stream: WebMediaStreamLike | null): void {
  if (!stream) return;
  try {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore track stop error
      }
    }
  } catch {
    // ignore stream cleanup error
  }
}

export function createWebVoiceClipRecorder(
  deps: WebVoiceClipRecorderDeps = {}
): VoiceClipRecorderWithCapability {
  const now = deps.now ?? (() => Date.now());
  const clipIdGenerator =
    deps.clipIdGenerator ??
    (() => `clip-${now()}-${Math.random().toString(36).slice(2, 10)}`);

  interface ActiveWebCaptureInstance {
    readonly gen: number;
    readonly recorder: WebMediaRecorderLike;
    readonly stream: WebMediaStreamLike;
    readonly chunks: WebBlobLike[];
    readonly startedAtMs: number;
    readonly selectedRawMime: string;
    recognition: WebSpeechRecognitionLike | null;
    recognizedText: string;
    offlineTranscribeSkipped: boolean;
    cancelled: boolean;
  }

  let recording = false;
  let captureGeneration = 0;
  let playbackGeneration = 0;
  let activeCapture: ActiveWebCaptureInstance | null = null;

  let currentAudio: WebAudioElementLike | null = null;
  let currentObjectUrl: string | null = null;

  const getGlobal = () =>
    globalThis as unknown as {
      navigator?: {
        mediaDevices?: {
          getUserMedia?: (constraints: {
            audio: boolean;
          }) => Promise<WebMediaStreamLike>;
        };
      };
      MediaRecorder?: WebMediaRecorderCtorLike;
      SpeechRecognition?: new () => WebSpeechRecognitionLike;
      webkitSpeechRecognition?: new () => WebSpeechRecognitionLike;
      Audio?: new (src?: string) => WebAudioElementLike;
      speechSynthesis?: WebSpeechSynthesisLike;
      SpeechSynthesisUtterance?: new (text: string) => WebSpeechUtteranceLike;
      indexedDB?: IDBFactory;
      URL?: {
        createObjectURL?: (blob: Blob) => string;
        revokeObjectURL?: (url: string) => void;
      };
    };

  const resolveIndexedDB = (): IDBFactory | null =>
    deps.indexedDB !== undefined
      ? deps.indexedDB
      : getGlobal().indexedDB ?? null;

  const revokeObjectUrlSafe = (url: string | null): void => {
    if (!url) return;
    const revokeFn =
      deps.revokeObjectURL !== undefined
        ? deps.revokeObjectURL
        : getGlobal().URL?.revokeObjectURL ?? null;
    if (typeof revokeFn === 'function') {
      try {
        revokeFn(url);
      } catch {
        // ignore revokeObjectURL error
      }
    }
  };

  const stopAudioPlayback = (): void => {
    playbackGeneration += 1;
    const audio = currentAudio;
    const objectUrl = currentObjectUrl;
    currentAudio = null;
    currentObjectUrl = null;
    if (audio) {
      try {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.currentTime = 0;
      } catch {
        // ignore playback stop error
      }
    }
    revokeObjectUrlSafe(objectUrl);
  };

  const stopCoachSpeech = (): void => {
    stopCleanSpeech();
    const synth =
      deps.speechSynthesis !== undefined
        ? deps.speechSynthesis
        : getGlobal().speechSynthesis ?? null;
    if (!synth) return;
    try {
      synth.cancel();
    } catch {
      // ignore speechSynthesis cancel error
    }
  };

  const cleanupCaptureInstance = (
    capture: ActiveWebCaptureInstance | null
  ): void => {
    if (activeCapture === capture) {
      activeCapture = null;
    }
    recording = false;
    if (!capture) return;
    capture.cancelled = true;
    const rec = capture.recognition;
    capture.recognition = null;
    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
      } catch {
        // ignore recognition abort error
      }
    }
    releaseMediaStream(capture.stream);
  };

  const cancelHoldRecording = async (): Promise<void> => {
    captureGeneration += 1;
    const capture = activeCapture;
    activeCapture = null;
    recording = false;

    if (!capture) return;
    capture.cancelled = true;
    capture.recognizedText = '';
    const recorder = capture.recorder;
    const stream = capture.stream;
    const rec = capture.recognition;
    capture.recognition = null;

    if (rec) {
      try {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        rec.abort();
      } catch {
        // ignore
      }
    }

    if (recorder) {
      try {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        recorder.onerror = null;
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
    }

    releaseMediaStream(stream);
  };

  const startHoldRecording = async (
    options?: StartHoldRecordingOptions
  ): Promise<void> => {
    stopAudioPlayback();
    stopCoachSpeech();

    if (recording || activeCapture) {
      await cancelHoldRecording();
    }

    const myGen = ++captureGeneration;

    const g = getGlobal();
    const getUserMediaFn =
      deps.getUserMedia ??
      (g.navigator?.mediaDevices?.getUserMedia
        ? (constraints: { audio: boolean }) =>
            g.navigator!.mediaDevices!.getUserMedia!(constraints)
        : undefined);

    if (typeof getUserMediaFn !== 'function') {
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        '当前浏览器不支持麦克风录音，请使用现代浏览器（HTTPS / localhost）或点击左下角键盘输入。'
      );
    }

    const RecorderCtor =
      deps.MediaRecorderCtor !== undefined
        ? deps.MediaRecorderCtor
        : g.MediaRecorder ?? null;

    if (!RecorderCtor) {
      throw new AudioBridgeError(
        'AUDIO_UNAVAILABLE',
        '当前浏览器不支持 MediaRecorder 录音，请升级浏览器或点击左下角键盘输入。'
      );
    }

    let stream: WebMediaStreamLike;
    try {
      stream = await getUserMediaFn({ audio: true });
    } catch (err) {
      // 取消/离页后迟到的权限拒绝静默忽略
      if (myGen !== captureGeneration) {
        return;
      }
      const detail = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        `无法获取麦克风权限${detail ? `（${detail}）` : ''}，请在浏览器地址栏允许麦克风访问后重试。`
      );
    }

    // 迟到的麦克风授权：若期间已调用 cancelHoldRecording/stopHoldRecording/stopAll，立刻释放全部轨道，绝不启动录音器！
    if (myGen !== captureGeneration) {
      releaseMediaStream(stream);
      return;
    }

    const preferredMime = resolvePreferredMimeType(RecorderCtor);
    let recorder: WebMediaRecorderLike;
    try {
      recorder = preferredMime
        ? new RecorderCtor(stream, { mimeType: preferredMime })
        : new RecorderCtor(stream);
    } catch (err) {
      releaseMediaStream(stream);
      if (myGen !== captureGeneration) {
        return;
      }
      const detail = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'RECORDING_ERROR',
        `初始化浏览器录音器失败${detail ? `（${detail}）` : ''}，请重试。`
      );
    }

    if (myGen !== captureGeneration) {
      releaseMediaStream(stream);
      return;
    }

    // 每次录音创建独立局部 instanceChunks 与 capture 实例闭包，彻底阻断延迟 ondataavailable 混入下一段录音
    const instanceChunks: WebBlobLike[] = [];
    const capture: ActiveWebCaptureInstance = {
      gen: myGen,
      recorder,
      stream,
      chunks: instanceChunks,
      startedAtMs: now(),
      selectedRawMime: recorder.mimeType || preferredMime || 'audio/webm',
      recognition: null,
      recognizedText: '',
      offlineTranscribeSkipped: false,
      cancelled: false,
    };
    activeCapture = capture;

    recorder.ondataavailable = (event) => {
      if (!capture.cancelled && event?.data && event.data.size > 0) {
        instanceChunks.push(event.data);
      }
    };

    recorder.onerror = () => {
      if (capture.cancelled || myGen !== captureGeneration) return;
      options?.onError?.(
        new AudioBridgeError('RECORDING_ERROR', '录音过程中发生音频异常。')
      );
    };

    try {
      recorder.start(200);
      recording = true;
    } catch (err) {
      cleanupCaptureInstance(capture);
      const detail = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'RECORDING_ERROR',
        `启动麦克风录音失败${detail ? `（${detail}）` : ''}，请稍后重试。`
      );
    }

    // 若浏览器支持 Web SpeechRecognition，同步启动中文实时语音转写（不可用或出错绝不中断原声录制）
    // 隐私硬门禁：当 requireLocalOnly === true（如 device_speech「零外发」模式）时，
    // 严禁调用可能将音频上传至浏览器云端服务的默认 SpeechRecognition.start()，
    // 除非浏览器显式支持本地离线识别属性 processLocally 且成功设为 true！
    const SpeechRecCtor =
      deps.SpeechRecognitionCtor !== undefined
        ? deps.SpeechRecognitionCtor
        : g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;

    if (SpeechRecCtor && myGen === captureGeneration && !capture.cancelled) {
      try {
        const recognition = new SpeechRecCtor();
        let canStartRecognition = true;

        if (options?.requireLocalOnly === true) {
          canStartRecognition = false;
          if ('processLocally' in recognition) {
            try {
              recognition.processLocally = true;
              if (recognition.processLocally === true) {
                canStartRecognition = true;
              }
            } catch {
              canStartRecognition = false;
            }
          }
          if (!canStartRecognition) {
            capture.offlineTranscribeSkipped = true;
          }
        }

        if (canStartRecognition && myGen === captureGeneration && !capture.cancelled) {
          recognition.lang = options?.language ?? 'zh-CN';
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.onresult = (event) => {
            if (capture.cancelled || !event?.results) return;
            let finalPart = '';
            let interimPart = '';
            for (let i = 0; i < event.results.length; i += 1) {
              const res = event.results[i];
              const text = res?.[0]?.transcript ?? '';
              if (!text) continue;
              if (res?.isFinal) {
                finalPart += text;
              } else {
                interimPart += text;
              }
            }
            const combined = `${finalPart}${interimPart}`.trim();
            if (combined) {
              capture.recognizedText = combined;
              options?.onInterimTranscript?.(combined);
            }
          };
          recognition.onerror = () => {
            // 离线无网/no-speech/aborted 时静默降级，确保原声录音不受任何影响
          };
          capture.recognition = recognition;
          recognition.start();
        }
      } catch {
        capture.recognition = null;
      }
    } else if (options?.requireLocalOnly === true) {
      capture.offlineTranscribeSkipped = true;
    }
  };

  const stopHoldRecording = async (): Promise<RecordedVoiceClip | null> => {
    // 无论当前是否已进入 recording，都立即递增代际令牌，阻断尚未返回的 getUserMedia 迟到启动！
    captureGeneration += 1;
    const capture = activeCapture;
    if (!recording && !capture) {
      return null;
    }

    recording = false;
    activeCapture = null;
    if (!capture) {
      return null;
    }

    const recorder = capture.recorder;
    const stream = capture.stream;
    const recognition = capture.recognition;
    capture.recognition = null;
    const startTs = capture.startedAtMs;

    // 1. 优雅结束 SpeechRecognition，留出最多 220ms 等待尾字定稿
    if (recognition) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          recognition.onend = null;
          resolve();
        };
        const timer = setTimeout(finish, 220);
        recognition.onend = finish;
        try {
          recognition.stop();
        } catch {
          finish();
        }
      });
    }

    // 2. 停止 MediaRecorder 并等待最终 dataavailable 与 onstop，无论成功失败都彻底释放所有麦克风轨道
    try {
      if (recorder && recorder.state !== 'inactive') {
        await new Promise<void>((resolve) => {
          let done = false;
          const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            recorder.onstop = null;
            recorder.ondataavailable = null;
            resolve();
          };
          const timer = setTimeout(finish, 1500);
          recorder.onstop = finish;
          try {
            recorder.stop();
          } catch {
            finish();
          }
        });
      }
    } finally {
      if (recorder) {
        recorder.ondataavailable = null;
      }
      releaseMediaStream(stream);
    }

    if (capture.cancelled) {
      return null;
    }

    const chunks = capture.chunks;
    const finalTranscript = capture.recognizedText.trim();

    const rawMime =
      recorder?.mimeType ||
      chunks[0]?.type ||
      capture.selectedRawMime ||
      'audio/webm';
    const normalizedMime = normalizeClipMimeType(rawMime);
    const durationSec = computeClipDurationSec(now() - startTs);

    const bytes = await readChunksToBytes(chunks);
    if (bytes.byteLength === 0) {
      return null;
    }

    const audioBase64 = bytesToBase64(bytes);
    let audioUri: string;

    if (isTauriDesktop()) {
      const clipId = clipIdGenerator();
      try {
        const absPath = await invokeDesktop<string>('audio_clip_save', {
          id: clipId,
          mimeType: normalizedMime,
          dataBase64: audioBase64,
        });
        audioUri = toDesktopMediaUrl(absPath);
      } catch {
        audioUri = `data:${normalizedMime};base64,${audioBase64}`;
      }
    } else if (bytes.byteLength < MAX_INLINE_AUDIO_BYTES) {
      audioUri = `data:${normalizedMime};base64,${audioBase64}`;
    } else {
      // 长录音（>= 512 KiB）严禁再使用刷新即失效的临时 blob: URL，统一写入独立 IndexedDB 音频库并返回持久化 idb-clip://<id>
      const idbFactory = resolveIndexedDB();
      if (idbFactory) {
        const clipId = clipIdGenerator();
        try {
          await saveWebAudioClipToIndexedDb(idbFactory, {
            id: clipId,
            bytes: new Uint8Array(bytes),
            mimeType: normalizedMime,
            durationSec,
            createdAt: new Date(now()).toISOString(),
          });
          audioUri = `${IDB_AUDIO_CLIP_SCHEME}${clipId}`;
        } catch {
          audioUri = `data:${normalizedMime};base64,${audioBase64}`;
        }
      } else {
        // Node / 无 IndexedDB 测试环境优雅回落 Data URL
        audioUri = `data:${normalizedMime};base64,${audioBase64}`;
      }
    }

    return {
      audioUri,
      audioBase64,
      mimeType: normalizedMime,
      durationSec,
      recognizedText: finalTranscript,
      ...(capture.offlineTranscribeSkipped
        ? {
            offlineTranscribeSkipped: true,
            notice:
              '当前浏览器不支持离线语音转写，已保留原声录音，可回放后手动补写或开启在线模式。',
          }
        : {}),
    };
  };

  const playAudioUri = async (
    uri: string,
    options?: PlayAudioOptions
  ): Promise<void> => {
    const cleaned = uri.trim();
    if (!cleaned) {
      options?.onEnded?.();
      return;
    }

    stopAudioPlayback();
    stopCoachSpeech();

    const myPlayGen = ++playbackGeneration;
    if (!replaySource(cleaned, 'web')) {
      options?.onError?.(new Error(REPLAY_UNAVAILABLE));
      return;
    }

    const AudioCtor =
      deps.AudioCtor !== undefined ? deps.AudioCtor : getGlobal().Audio ?? null;

    if (!AudioCtor) {
      options?.onError?.(new Error('当前环境不支持浏览器音频播放。'));
      return;
    }

    let playbackSrc = cleaned;
    let transientObjectUrl: string | null = null;

    if (cleaned.startsWith(IDB_AUDIO_CLIP_SCHEME)) {
      const clipId = cleaned.slice(IDB_AUDIO_CLIP_SCHEME.length).trim();
      const idbFactory = resolveIndexedDB();
      if (!clipId || !idbFactory) {
        options?.onError?.(
          new Error('当前环境不支持读取本地 IndexedDB 持久化录音。')
        );
        return;
      }

      let record: StoredWebAudioClipRecord | null = null;
      try {
        record = await loadWebAudioClipFromIndexedDb(idbFactory, clipId);
      } catch (err) {
        if (myPlayGen !== playbackGeneration) return;
        options?.onError?.(
          err instanceof Error
            ? err
            : new Error('读取本地持久化录音失败，请重试。')
        );
        return;
      }

      // 异步读取期间若已切歌或停止回放，直接放弃避免幽灵播音
      if (myPlayGen !== playbackGeneration) {
        return;
      }

      if (!record) {
        options?.onError?.(
          new Error('未在本地存储中找到该段录音，可能已被清理。')
        );
        return;
      }

      const clipMime = record.mimeType || 'audio/webm';
      let blobToPlay: Blob | null = null;
      let rawBytes: Uint8Array | null = null;

      if (record.bytes instanceof Uint8Array) {
        rawBytes = record.bytes;
        if (typeof Blob !== 'undefined') {
          blobToPlay = new Blob([record.bytes.slice().buffer], {
            type: clipMime,
          });
        }
      } else if (record.bytes instanceof ArrayBuffer) {
        rawBytes = new Uint8Array(record.bytes);
        if (typeof Blob !== 'undefined') {
          blobToPlay = new Blob([record.bytes], { type: clipMime });
        }
      } else if (record.blob) {
        blobToPlay = record.blob;
      }

      const createUrlFn =
        deps.createObjectURL !== undefined
          ? deps.createObjectURL
          : getGlobal().URL?.createObjectURL ?? null;

      if (blobToPlay && typeof createUrlFn === 'function') {
        transientObjectUrl = createUrlFn(blobToPlay);
        playbackSrc = transientObjectUrl;
      } else if (rawBytes) {
        playbackSrc = `data:${normalizeClipMimeType(clipMime)};base64,${bytesToBase64(rawBytes)}`;
      } else {
        options?.onError?.(
          new Error('本地持久化录音数据已损坏或缺少音频内容。')
        );
        return;
      }
    }

    if (myPlayGen !== playbackGeneration) {
      revokeObjectUrlSafe(transientObjectUrl);
      return;
    }

    const audio = new AudioCtor(playbackSrc);
    currentAudio = audio;
    currentObjectUrl = transientObjectUrl;

    let releasedUrl = false;
    const releaseThisObjectUrl = () => {
      if (releasedUrl) return;
      releasedUrl = true;
      if (currentObjectUrl === transientObjectUrl) {
        currentObjectUrl = null;
      }
      revokeObjectUrlSafe(transientObjectUrl);
    };

    audio.onended = () => {
      if (currentAudio === audio) {
        currentAudio = null;
      }
      releaseThisObjectUrl();
      options?.onEnded?.();
    };

    audio.onerror = () => {
      if (currentAudio === audio) {
        currentAudio = null;
      }
      releaseThisObjectUrl();
      options?.onError?.(
        new Error('录音音频回放失败，可能格式不受当前浏览器支持。')
      );
    };

    try {
      await audio.play();
    } catch (err) {
      if (currentAudio === audio) {
        currentAudio = null;
      }
      releaseThisObjectUrl();
      options?.onError?.(
        err instanceof Error ? err : new Error('音频播放被浏览器阻止，请重试。')
      );
    }
  };

  const speakCoachText = (text: string, options?: SpeakCoachOptions): void => {
    if (!text.trim()) {
      options?.onEnded?.();
      return;
    }

    stopAudioPlayback();
    stopCoachSpeech();

    const g = getGlobal();
    const synth =
      deps.speechSynthesis !== undefined
        ? deps.speechSynthesis
        : g.speechSynthesis ?? null;
    const UtteranceCtor =
      deps.SpeechSynthesisUtteranceCtor !== undefined
        ? deps.SpeechSynthesisUtteranceCtor
        : g.SpeechSynthesisUtterance ?? null;

    if (!synth || !UtteranceCtor) {
      options?.onEnded?.();
      return;
    }

    const runtimePrefs = getRuntimeSpeechPreferences();
    speakCleanChunkedText(text, {
      language: options?.language ?? 'zh-CN',
      rate: options?.rate ?? runtimePrefs.ttsRate,
      pitch: options?.pitch ?? 1.0,
      voiceId:
        options?.voiceId !== undefined
          ? options.voiceId
          : runtimePrefs.localTtsVoiceId,
      requireLocalVoiceOnly: options?.requireLocalVoiceOnly,
      skipSanitize: options?.skipSanitize,
      respectAutoSpeak: options?.respectAutoSpeak,
      synth,
      UtteranceCtor,
      onEnded: options?.onEnded,
      onError: options?.onError,
    });
  };

  const probeWebSpeechProcessLocally = (
    SpeechRecCtor: new () => WebSpeechRecognitionLike
  ): boolean => {
    try {
      if (
        SpeechRecCtor.prototype &&
        'processLocally' in SpeechRecCtor.prototype
      ) {
        return true;
      }
      const probe = new SpeechRecCtor();
      if ('processLocally' in probe) {
        probe.processLocally = true;
        return probe.processLocally === true;
      }
    } catch {
      return false;
    }
    return false;
  };

  const getSpeechRecognitionCapability = (): SpeechRecognitionCapability => {
    const g = getGlobal();
    const hasGetUserMedia =
      typeof deps.getUserMedia === 'function' ||
      typeof g.navigator?.mediaDevices?.getUserMedia === 'function';
    const RecorderCtor =
      deps.MediaRecorderCtor !== undefined
        ? deps.MediaRecorderCtor
        : g.MediaRecorder ?? null;
    const canRecordAudio =
      hasGetUserMedia && typeof RecorderCtor === 'function';

    const SpeechRecCtor =
      deps.SpeechRecognitionCtor !== undefined
        ? deps.SpeechRecognitionCtor
        : g.SpeechRecognition ?? g.webkitSpeechRecognition ?? null;
    if (typeof SpeechRecCtor === 'function') {
      const canOfflineTranscribe = probeWebSpeechProcessLocally(SpeechRecCtor);
      if (canOfflineTranscribe) {
        return {
          supported: true,
          mode: 'web_speech',
          canRecordAudio,
          canOfflineTranscribe: true,
          requiresNetworkForStt: false,
          label: '浏览器本地语音识别可用（本机离线）',
          detail:
            '当前浏览器支持 processLocally 本机离线语音识别，按住说话可在零外发前提下同步转写文字并保留原声回放。',
        };
      }
      return {
        supported: true,
        mode: 'web_speech',
        canRecordAudio,
        canOfflineTranscribe: false,
        requiresNetworkForStt: true,
        label: '浏览器本地语音识别可用（需联网云端转写）',
        detail:
          '当前浏览器内置 SpeechRecognition 通常需联网将音频发送至浏览器厂商云端服务器，不支持真正离线/零外发转写；仅本机模式下将保留原声录音，可回放后手动补写或开启在线模式。',
        reason:
          '浏览器 SpeechRecognition 未支持 processLocally 本机离线模式，需联网转写。',
      };
    }
    return {
      supported: false,
      mode: 'record_only',
      canRecordAudio,
      canOfflineTranscribe: false,
      requiresNetworkForStt: false,
      label: '录音 + 补字模式',
      detail: canRecordAudio
        ? '当前浏览器支持麦克风原声录音，但不支持离线语音转写；录完原声后可回放并手动补写文字，或开启在线模式继续对话（零外发）。'
        : '当前浏览器不支持麦克风录音与离线语音转写，请使用现代浏览器（HTTPS / localhost）或直接打字输入。',
      reason: canRecordAudio
        ? '当前浏览器不支持离线语音转写。'
        : '当前浏览器不支持麦克风录音与离线语音转写。',
    };
  };

  const stopAll = async (): Promise<void> => {
    await cancelHoldRecording();
    stopAudioPlayback();
    stopCoachSpeech();
  };

  return {
    get isRecording(): boolean {
      return recording;
    },
    getSpeechRecognitionCapability,
    startHoldRecording,
    stopHoldRecording,
    cancelHoldRecording,
    playAudioUri,
    stopAudioPlayback,
    speakCoachText,
    stopCoachSpeech,
    stopAll,
  };
}

const defaultWebRecorder = createWebVoiceClipRecorder();
let overrideRecorder: VoiceClipRecorderController | null = null;

function activeController(): VoiceClipRecorderController {
  return overrideRecorder ?? defaultWebRecorder;
}

/** 仅供自动化测试替换平台录音/回放实例 */
export function setVoiceClipRecorderOverride(
  custom: VoiceClipRecorderController | null
): void {
  overrideRecorder = custom;
}

export const voiceClipRecorder: VoiceClipRecorderWithCapability = {
  get isRecording(): boolean {
    return activeController().isRecording;
  },
  getSpeechRecognitionCapability: () =>
    activeController().getSpeechRecognitionCapability?.() ??
    defaultWebRecorder.getSpeechRecognitionCapability(),
  startHoldRecording: (options) =>
    activeController().startHoldRecording(options),
  stopHoldRecording: () => activeController().stopHoldRecording(),
  cancelHoldRecording: () => activeController().cancelHoldRecording(),
  playAudioUri: (uri, options) => activeController().playAudioUri(uri, options),
  stopAudioPlayback: () => activeController().stopAudioPlayback(),
  speakCoachText: (text, options) =>
    activeController().speakCoachText(text, options),
  stopCoachSpeech: () => activeController().stopCoachSpeech(),
  stopAll: () => activeController().stopAll(),
};

export function getSpeechRecognitionCapability(): SpeechRecognitionCapability {
  return voiceClipRecorder.getSpeechRecognitionCapability();
}

export function startHoldRecording(
  options?: StartHoldRecordingOptions
): Promise<void> {
  return voiceClipRecorder.startHoldRecording(options);
}

export function stopHoldRecording(): Promise<RecordedVoiceClip | null> {
  return voiceClipRecorder.stopHoldRecording();
}

export function cancelHoldRecording(): Promise<void> {
  return voiceClipRecorder.cancelHoldRecording();
}

export function playAudioUri(
  uri: string,
  options?: PlayAudioOptions
): Promise<void> {
  return voiceClipRecorder.playAudioUri(uri, options);
}

export function stopAudioPlayback(): void {
  voiceClipRecorder.stopAudioPlayback();
}

export function speakCoachText(
  text: string,
  options?: SpeakCoachOptions
): void {
  voiceClipRecorder.speakCoachText(text, options);
}

export function stopCoachSpeech(): void {
  voiceClipRecorder.stopCoachSpeech();
}

export function stopAllVoiceClipActivity(): Promise<void> {
  return voiceClipRecorder.stopAll();
}
