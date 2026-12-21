/**
 * 晴语（LumiTalk）原生端（iOS / Android）「按住说话」真实麦克风录音与原声回放引擎。
 *
 * - 复用 `src/platform/nativeModules.ts` 的 `tryLoadNativeAudio()` / `tryLoadNativeSpeech()`；
 * - 共享类型全部来自 `./voiceClipRecorderShared`；
 * - 严禁动态 `require(var)`，所有原生模块加载均为静态字面量；
 * - 按住录音使用 `expo-audio` 的 `AudioRecorder` 录制 `.m4a`，松开保留真实 `file://...` URI、时长与 Base64；
 * - 回放使用 `expo-audio` 的 `createAudioPlayer` 互斥播放 `.m4a`；教练重听使用 `expo-speech`。
 */

import { materializeReplay, removePrivateClip } from './clipPlayer';
import { detectNativeAudioMimeType } from '../infrastructure/voice/nativeAudioBridge';
import {
  AudioBridgeError,
  bytesToBase64,
} from '../infrastructure/voice/webAudioBridge';
import {
  tryLoadNativeAudio,
  tryLoadNativeSpeech,
  type ExpoAudioModuleLike,
  type ExpoAudioPlayerLike,
  type ExpoAudioRecorderLike,
  type ExpoSpeechModuleLike,
} from './nativeModules';
import {
  getRuntimeSpeechPreferences,
  speakCleanChunkedText,
  stopCleanSpeech,
  type NativeTtsSpeechModuleLike,
} from './ttsEngine';
import {
  replaySource,
  REPLAY_UNAVAILABLE,
  computeClipDurationSec,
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
} from './voiceClipRecorderShared';

export {
  computeClipDurationSec,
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

interface ExpoAudioPlaybackStatus {
  didJustFinish?: boolean;
  playing?: boolean;
  isLoaded?: boolean;
  currentTime?: number;
  duration?: number;
  error?: string | Error | { message?: string } | null;
  playbackState?: string;
}

interface ExpoAudioPlayerWithEvents extends ExpoAudioPlayerLike {
  addListener?: (
    eventName: string,
    listener: (status: ExpoAudioPlaybackStatus) => void
  ) => { remove?: () => void };
}

interface OptionalExpoFileInstance {
  base64?(): Promise<string> | string;
  bytes?(): Promise<Uint8Array> | Uint8Array;
}

interface OptionalFileSystemModule {
  File?: new (uri: string) => OptionalExpoFileInstance;
  readAsStringAsync?: (
    uri: string,
    options?: { encoding?: string }
  ) => Promise<string>;
  EncodingType?: {
    Base64?: string;
  };
}

declare const require: undefined | ((moduleName: string) => unknown);

const DEFAULT_HOLD_RECORDING_OPTIONS: Record<string, unknown> = {
  extension: '.m4a',
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 64_000,
};

function tryLoadNativeFileSystem(): OptionalFileSystemModule | null {
  try {
    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-file-system') as
        | OptionalFileSystemModule
        | undefined;
      if (
        mod &&
        (typeof mod.File === 'function' ||
          typeof mod.readAsStringAsync === 'function')
      ) {
        return mod;
      }
    }
  } catch {
    // 非原生环境或测试环境安全降级
  }
  return null;
}

async function defaultReadNativeUriAsBase64(
  uri: string
): Promise<string | undefined> {
  const fsMod = tryLoadNativeFileSystem();
  if (fsMod) {
    if (typeof fsMod.File === 'function') {
      try {
        const fileObj = new fsMod.File(uri);
        if (typeof fileObj.base64 === 'function') {
          const b64 = await fileObj.base64();
          if (typeof b64 === 'string' && b64.trim().length > 0) {
            return b64.trim();
          }
        }
        if (typeof fileObj.bytes === 'function') {
          const bytes = await fileObj.bytes();
          if (bytes instanceof Uint8Array && bytes.byteLength > 0) {
            return bytesToBase64(bytes);
          }
        }
      } catch {
        // 回退到旧 API 或 fetch
      }
    }

    if (typeof fsMod.readAsStringAsync === 'function') {
      try {
        const b64 = await fsMod.readAsStringAsync(uri, {
          encoding: fsMod.EncodingType?.Base64 ?? 'base64',
        });
        if (b64.trim().length > 0) return b64.trim();
      } catch {
        // 回退到 fetch
      }
    }
  }

  if (typeof fetch === 'function') {
    try {
      const response = await fetch(uri);
      if (response.ok) {
        const buffer = await response.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        if (bytes.byteLength > 0) {
          return bytesToBase64(bytes);
        }
      }
    } catch {
      // 本地回放依然可使用 file:// URI，读取 base64 失败时不阻断保存
    }
  }

  return undefined;
}

export interface NativeSpeechRecognizerStartOptions {
  language?: string;
  requireLocalOnly?: boolean;
  onInterimTranscript?: (text: string) => void;
  onError?: (err: Error) => void;
}

export interface NativeSpeechRecognizerLike {
  /** 可选可用性自检（返回 false 时诚实降级为 record_only） */
  isAvailable?: () => boolean;
  /** 可选：检测是否真正支持本机离线识别（返回 false 时视为依赖系统云端识别，requireLocalOnly 下禁止调用） */
  supportsOnDeviceRecognition?: () => boolean;
  /** 录音开始时启动端侧实时识别 */
  start?: (
    options?: NativeSpeechRecognizerStartOptions
  ) => Promise<void> | void;
  /** 录音结束时停止并返回最终识别文本 */
  stop?: () => Promise<string | null | undefined> | string | null | undefined;
  /** 录音取消时中止端侧识别 */
  abort?: () => Promise<void> | void;
  /** 可选：基于本地录音文件执行端侧离线转写 */
  transcribeFile?: (
    uri: string,
    options?: { language?: string; requireLocalOnly?: boolean }
  ) => Promise<string | null | undefined>;
}

export interface OptionalExpoSpeechRecognitionNativeModule {
  isRecognitionAvailable?: () => boolean;
  supportsOnDeviceRecognition?: () => boolean;
  requestPermissionsAsync?: () => Promise<{ granted: boolean }>;
  start?: (options?: Record<string, unknown>) => void;
  stop?: () => void;
  abort?: () => void;
  addListener?: (
    eventName: string,
    listener: (event: {
      results?: Array<{ transcript?: string }>;
      isFinal?: boolean;
      error?: string;
      message?: string;
    }) => void
  ) => { remove?: () => void };
}

export interface ExpoSpeechRecognitionBridgeOptions {
  /** 调用 stop() 后等待原生 'end' 事件回传最终转写的最大超时（毫秒，默认 450ms） */
  stopFlushTimeoutMs?: number;
}

/**
 * 将 `expo-speech-recognition` 原生模块适配为 `NativeSpeechRecognizerLike`：
 * - 支持 `requestPermissionsAsync` 授权与拒绝降级（拒绝时仍保留 .m4a 录音）；
 * - `requireLocalOnly: true` 且不支持端侧识别时零授权请求、零启动；
 * - 监听 `result` / `error` / `end` 并在 `stop()` 时有界等待最终结果落定后清理监听。
 */
export function createExpoSpeechRecognitionBridge(
  nativeMod: OptionalExpoSpeechRecognitionNativeModule,
  bridgeOptions: ExpoSpeechRecognitionBridgeOptions = {}
): NativeSpeechRecognizerLike {
  const stopFlushTimeoutMs = bridgeOptions.stopFlushTimeoutMs ?? 450;
  let latestTranscript = '';
  let sessionGen = 0;
  let resultSub: { remove?: () => void } | null = null;
  let errorSub: { remove?: () => void } | null = null;
  let endSub: { remove?: () => void } | null = null;
  let stopResolve: (() => void) | null = null;
  let stopTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanupSubs = () => {
    for (const sub of [resultSub, errorSub, endSub]) {
      try {
        sub?.remove?.();
      } catch {
        // ignore
      }
    }
    resultSub = null;
    errorSub = null;
    endSub = null;
  };

  const settleStopWaiter = () => {
    if (stopTimer !== null) {
      clearTimeout(stopTimer);
      stopTimer = null;
    }
    const resolve = stopResolve;
    stopResolve = null;
    if (resolve) resolve();
  };

  const checkSupportsOnDevice = (): boolean => {
    try {
      return typeof nativeMod.supportsOnDeviceRecognition === 'function'
        ? Boolean(nativeMod.supportsOnDeviceRecognition())
        : false;
    } catch {
      return false;
    }
  };

  return {
    isAvailable: () =>
      typeof nativeMod.isRecognitionAvailable === 'function'
        ? Boolean(nativeMod.isRecognitionAvailable())
        : true,
    supportsOnDeviceRecognition: checkSupportsOnDevice,
    start: async (options) => {
      const myGen = ++sessionGen;
      settleStopWaiter();
      cleanupSubs();
      latestTranscript = '';
      if (options?.requireLocalOnly === true && !checkSupportsOnDevice()) {
        return;
      }
      if (typeof nativeMod.requestPermissionsAsync === 'function') {
        try {
          const perm = await nativeMod.requestPermissionsAsync();
          if (myGen !== sessionGen || !perm?.granted) {
            return;
          }
        } catch {
          return;
        }
      }
      if (myGen !== sessionGen) {
        return;
      }
      if (typeof nativeMod.addListener === 'function') {
        resultSub = nativeMod.addListener('result', (event) => {
          const text = event?.results?.[0]?.transcript?.trim() ?? '';
          if (myGen === sessionGen && text) {
            latestTranscript = text;
            options?.onInterimTranscript?.(text);
          }
        });
        errorSub = nativeMod.addListener('error', (event) => {
          if (myGen !== sessionGen) return;
          if (event?.error && event.error !== 'aborted') {
            options?.onError?.(
              new Error(event.message?.trim() || event.error)
            );
          }
          settleStopWaiter();
        });
        endSub = nativeMod.addListener('end', () => {
          if (myGen === sessionGen) {
            settleStopWaiter();
          }
        });
      }
      nativeMod.start?.({
        lang: options?.language ?? 'zh-CN',
        interimResults: true,
        requiresOnDeviceRecognition: options?.requireLocalOnly === true,
        addsPunctuation: true,
      });
    },
    stop: async () => {
      const activeGen = sessionGen;
      const hasEndListener = endSub !== null;
      let endPromise: Promise<void> | null = null;
      if (hasEndListener) {
        endPromise = new Promise<void>((resolve) => {
          stopResolve = resolve;
          if (stopFlushTimeoutMs > 0) {
            stopTimer = setTimeout(() => {
              settleStopWaiter();
            }, stopFlushTimeoutMs);
          }
        });
      }
      try {
        nativeMod.stop?.();
      } catch {
        settleStopWaiter();
      }
      if (endPromise) {
        await endPromise;
      }
      if (activeGen !== sessionGen) {
        return '';
      }
      const transcript = latestTranscript;
      cleanupSubs();
      return transcript;
    },
    abort: () => {
      sessionGen += 1;
      settleStopWaiter();
      try {
        nativeMod.abort?.();
      } catch {
        // ignore
      }
      cleanupSubs();
      latestTranscript = '';
    },
  };
}

interface OptionalExpoModulesCore {
  requireOptionalNativeModule?: <T = unknown>(moduleName: string) => T | null;
}

interface OptionalExpoSpeechRecognitionPackage {
  ExpoSpeechRecognitionModule?: OptionalExpoSpeechRecognitionNativeModule;
}

function tryLoadNativeSpeechRecognition(): NativeSpeechRecognizerLike | null {
  try {
    if (typeof require === 'function') {
      let nativeMod: OptionalExpoSpeechRecognitionNativeModule | null = null;
      try {
        // 静态字面量优先加载已安装的 expo-speech-recognition（Dev Client / 原生包）
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const pkg = require('expo-speech-recognition') as
          | OptionalExpoSpeechRecognitionPackage
          | undefined;
        if (pkg?.ExpoSpeechRecognitionModule) {
          nativeMod = pkg.ExpoSpeechRecognitionModule;
        }
      } catch {
        // 非原生环境或未链接原生二进制时回退探测
      }
      if (!nativeMod) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const core = require('expo-modules-core') as
          | OptionalExpoModulesCore
          | undefined;
        nativeMod =
          typeof core?.requireOptionalNativeModule === 'function'
            ? core.requireOptionalNativeModule<OptionalExpoSpeechRecognitionNativeModule>(
                'ExpoSpeechRecognition'
              )
            : null;
      }
      if (nativeMod && typeof nativeMod.start === 'function') {
        const available =
          typeof nativeMod.isRecognitionAvailable === 'function'
            ? Boolean(nativeMod.isRecognitionAvailable())
            : true;
        if (!available) {
          return null;
        }
        return createExpoSpeechRecognitionBridge(nativeMod);
      }
    }
  } catch {
    // 非原生环境或未集成端侧识别引擎时诚实降级为 record_only
  }
  return null;
}

export interface NativeVoiceClipRecorderDeps {
  audioModule?: ExpoAudioModuleLike | null;
  speechModule?: ExpoSpeechModuleLike | null;
  speechRecognizer?: NativeSpeechRecognizerLike | null;
  readUriAsBase64?: (uri: string) => Promise<string | undefined>;
  recordingOptions?: Record<string, unknown>;
  replayCache?: string;
  now?: () => number;
  /** 原生播放启动或进度停滞无进展超时（毫秒，默认 2500ms；传 0 禁用） */
  playbackStallTimeoutMs?: number;
}

export function createNativeVoiceClipRecorder(
  deps: NativeVoiceClipRecorderDeps = {}
): VoiceClipRecorderWithCapability {
  const now = deps.now ?? (() => Date.now());
  const readUriAsBase64 = deps.readUriAsBase64 ?? defaultReadNativeUriAsBase64;
  const playbackStallTimeoutMs = deps.playbackStallTimeoutMs ?? 2_500;

  let recording = false;
  let captureGeneration = 0;
  let activeRecorder: ExpoAudioRecorderLike | null = null;
  let activeExtension = '.m4a';
  let startedAtMs = 0;
  let activeSpeechRecognizer: NativeSpeechRecognizerLike | null = null;
  let activeInterimTranscript = '';
  let activeRecordingLanguage = 'zh-CN';
  let activeRequireLocalOnly = false;
  let activeOfflineTranscribeSkipped = false;

  let currentReplayFile: string | null = null;
  let currentPlayer: ExpoAudioPlayerWithEvents | null = null;
  let currentPlayerSub: { remove?: () => void } | null = null;
  let currentPlayerTimer: ReturnType<typeof setTimeout> | null = null;
  let playbackGeneration = 0;

  const resolveAudio = (): ExpoAudioModuleLike | null =>
    deps.audioModule !== undefined ? deps.audioModule : tryLoadNativeAudio();

  const resolveSpeech = (): ExpoSpeechModuleLike | null =>
    deps.speechModule !== undefined ? deps.speechModule : tryLoadNativeSpeech();

  const resolveSpeechRecognizer = (): NativeSpeechRecognizerLike | null => {
    const candidate =
      deps.speechRecognizer !== undefined
        ? deps.speechRecognizer
        : tryLoadNativeSpeechRecognition();
    if (!candidate) return null;
    if (typeof candidate.isAvailable === 'function') {
      try {
        if (!candidate.isAvailable()) {
          return null;
        }
      } catch {
        return null;
      }
    }
    return candidate;
  };

  const resolveRecognizerSupportsOnDevice = (
    recognizer: NativeSpeechRecognizerLike
  ): boolean => {
    if (typeof recognizer.supportsOnDeviceRecognition === 'function') {
      try {
        return Boolean(recognizer.supportsOnDeviceRecognition());
      } catch {
        return false;
      }
    }
    // 仅当调用方在测试或自定义桥接中显式注入未声明 supportsOnDeviceRecognition 的端侧识别器时默认视为端侧；
    // 原生模块探测路径 tryLoadNativeSpeechRecognition 始终会显式暴露 supportsOnDeviceRecognition。
    return deps.speechRecognizer !== undefined;
  };

  const getSpeechRecognitionCapability = (): SpeechRecognitionCapability => {
    const audioMod = resolveAudio();
    const canRecordAudio = Boolean(
      audioMod &&
        typeof audioMod.requestRecordingPermissionsAsync === 'function' &&
        typeof audioMod.AudioModule?.AudioRecorder === 'function'
    );
    const recognizer = resolveSpeechRecognizer();
    if (recognizer) {
      const canOfflineTranscribe = resolveRecognizerSupportsOnDevice(recognizer);
      if (canOfflineTranscribe) {
        return {
          supported: true,
          mode: 'native_stt',
          canRecordAudio,
          canOfflineTranscribe: true,
          requiresNetworkForStt: false,
          label: '端侧语音转写可用（本机离线）',
          detail:
            '当前设备已接入原生端侧语音识别引擎，按住说话将实时离线转写为文字并保留原声回放（零外发）。',
        };
      }
      return {
        supported: true,
        mode: 'native_stt',
        canRecordAudio,
        canOfflineTranscribe: false,
        requiresNetworkForStt: true,
        label: '系统在线语音转写可用（不支持本机离线）',
        detail:
          '当前设备原生语音识别不支持本机离线模式，需联网使用系统云端识别；仅本机模式下将仅保留原声录音，可回放并手动补写或开启在线模式。',
        reason: '原生语音识别模块未开启或不支持 supportsOnDeviceRecognition。',
      };
    }
    return {
      supported: false,
      mode: 'record_only',
      canRecordAudio,
      canOfflineTranscribe: false,
      requiresNetworkForStt: false,
      label: '原声录音 + 补字模式（本机离线）',
      detail:
        '当前离线安装包未集成端侧语音转写引擎，仅本机模式下录完音将保留原声回放并提示补写文字，绝不会悄悄上传云端。',
      reason: canRecordAudio
        ? '当前原生环境未集成离线语音转写引擎。'
        : '当前原生环境未检测到可用的录音与语音转写模块。',
    };
  };

  const clearPlayerTimer = (): void => {
    if (currentPlayerTimer !== null) {
      clearTimeout(currentPlayerTimer);
      currentPlayerTimer = null;
    }
  };

  const stopAudioPlayback = (): void => {
    playbackGeneration += 1;
    clearPlayerTimer();
    const sub = currentPlayerSub;
    const player = currentPlayer;
    const replay = currentReplayFile;
    currentReplayFile = null;
    currentPlayerSub = null;
    currentPlayer = null;

    if (sub) {
      try {
        sub.remove?.();
      } catch {
        // ignore
      }
    }
    if (player) {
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
    removePrivateClip(replay);
  };

  const stopCoachSpeech = (): void => {
    stopCleanSpeech();
    const speechMod = resolveSpeech();
    if (!speechMod) return;
    try {
      void speechMod.stop();
    } catch {
      // ignore
    }
  };

  const restorePlaybackAudioMode = async (
    audioMod: ExpoAudioModuleLike | null
  ): Promise<void> => {
    if (!audioMod || typeof audioMod.setAudioModeAsync !== 'function') return;
    try {
      await audioMod.setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
      });
    } catch {
      // ignore
    }
  };

  const cancelHoldRecording = async (): Promise<void> => {
    captureGeneration += 1;
    const recorder = activeRecorder;
    const recognizer = activeSpeechRecognizer;
    activeRecorder = null;
    activeSpeechRecognizer = null;
    activeInterimTranscript = '';
    recording = false;
    if (recognizer && typeof recognizer.abort === 'function') {
      try {
        await recognizer.abort();
      } catch {
        // ignore
      }
    }
    if (recorder) {
      try {
        await recorder.stop();
      } catch {
        // ignore
      }
      try {
        recorder.release?.();
      } catch {
        // ignore
      }
    }
    await restorePlaybackAudioMode(resolveAudio());
  };

  const startHoldRecording = async (
    options?: StartHoldRecordingOptions
  ): Promise<void> => {
    stopAudioPlayback();
    stopCoachSpeech();

    if (recording || activeRecorder) {
      await cancelHoldRecording();
    }

    const myGen = ++captureGeneration;

    const audioMod = resolveAudio();
    if (!audioMod) {
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        '当前原生环境未检测到可用的 expo-audio 录音模块，无法获取麦克风权限。'
      );
    }

    let granted = false;
    try {
      if (audioMod.getRecordingPermissionsAsync) {
        granted = (await audioMod.getRecordingPermissionsAsync()).granted;
        if (myGen !== captureGeneration) return;
      }
      if (!granted) {
        granted = Boolean((await audioMod.requestRecordingPermissionsAsync())?.granted);
      }
    } catch (err) {
      if (myGen !== captureGeneration) {
        return;
      }
      const detail = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        `请求麦克风权限失败${detail ? `（${detail}）` : ''}，请在系统设置中允许晴语访问麦克风。`
      );
    }

    // 迟到的权限返回：若期间已被取消/停止/离页，绝不启动原生录音器
    if (myGen !== captureGeneration) {
      return;
    }

    if (!granted) {
      throw new AudioBridgeError(
        'MIC_PERMISSION_DENIED',
        '麦克风录音权限被拒绝，请在系统设置中允许晴语访问麦克风后重试。'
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
      deps.recordingOptions ??
      audioMod.RecordingPresets?.HIGH_QUALITY ??
      DEFAULT_HOLD_RECORDING_OPTIONS;
    const ext =
      typeof (preset as Record<string, unknown>)?.extension === 'string'
        ? String((preset as Record<string, unknown>).extension)
        : '.m4a';

    let preparedRecorder: ExpoAudioRecorderLike | null = null;
    try {
      if (typeof audioMod.setAudioModeAsync === 'function') {
        await audioMod.setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
      }

      if (myGen !== captureGeneration) {
        await restorePlaybackAudioMode(audioMod);
        return;
      }

      const recorder = new RecorderCtor(preset);
      preparedRecorder = recorder;
      await recorder.prepareToRecordAsync(preset);

      if (myGen !== captureGeneration) {
        try {
          await recorder.stop();
        } catch {
          // ignore stale prepared recorder cleanup error
        }
        await restorePlaybackAudioMode(audioMod);
        return;
      }

      recorder.record();

      activeRecorder = recorder;
      activeExtension = ext;
      startedAtMs = now();
      activeInterimTranscript = '';
      activeRecordingLanguage = options?.language ?? 'zh-CN';
      activeRequireLocalOnly = options?.requireLocalOnly === true;
      activeOfflineTranscribeSkipped = false;
      recording = true;

      const recognizer = resolveSpeechRecognizer();
      const recognizerCanRun =
        recognizer !== null &&
        (!activeRequireLocalOnly ||
          resolveRecognizerSupportsOnDevice(recognizer));
      if (activeRequireLocalOnly && !recognizerCanRun) {
        activeOfflineTranscribeSkipped = true;
      }
      if (recognizer && recognizerCanRun && myGen === captureGeneration) {
        activeSpeechRecognizer = recognizer;
        if (typeof recognizer.start === 'function') {
          try {
            await recognizer.start({
              language: activeRecordingLanguage,
              requireLocalOnly: activeRequireLocalOnly,
              onInterimTranscript: (text) => {
                const cleaned = text.trim();
                if (myGen === captureGeneration && cleaned) {
                  activeInterimTranscript = cleaned;
                  options?.onInterimTranscript?.(cleaned);
                }
              },
              onError: options?.onError,
            });
          } catch {
            // 端侧转写异常绝不阻断原声录制
          }
        }
      }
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
      activeRecorder = null;
      recording = false;
      await restorePlaybackAudioMode(audioMod);
      if (myGen !== captureGeneration) {
        return;
      }
      if (err instanceof AudioBridgeError) {
        throw err;
      }
      const detail = err instanceof Error ? err.message : '';
      throw new AudioBridgeError(
        'RECORDING_ERROR',
        `启动原生麦克风录音失败${detail ? `（${detail}）` : ''}，请稍后重试。`
      );
    }
  };

  const stopHoldRecording = async (): Promise<RecordedVoiceClip | null> => {
    const stopGen = ++captureGeneration;
    const recorder = activeRecorder;
    const recognizer = activeSpeechRecognizer;
    const interimTranscript = activeInterimTranscript;
    const recLanguage = activeRecordingLanguage;
    const recLocalOnly = activeRequireLocalOnly;
    const offlineTranscribeSkipped = activeOfflineTranscribeSkipped;
    const ext = activeExtension;
    const startTs = startedAtMs;

    activeRecorder = null;
    activeSpeechRecognizer = null;
    activeInterimTranscript = '';
    activeOfflineTranscribeSkipped = false;
    recording = false;

    if (!recorder) {
      if (recognizer && typeof recognizer.abort === 'function') {
        try {
          await recognizer.abort();
        } catch {
          // ignore
        }
      }
      return null;
    }

    try {
      await recorder.stop();
    } catch {
      // 忽略已停止的录音器异常
    } finally {
      await restorePlaybackAudioMode(resolveAudio());
    }

    if (stopGen !== captureGeneration) {
      return null;
    }

    const uri = recorder.uri?.trim() ?? '';
    try {
      recorder.release?.();
    } catch {
      // ignore
    }
    if (!uri) {
      return null;
    }

    const durationSec = computeClipDurationSec(now() - startTs);
    const audioBase64 = await readUriAsBase64(uri);
    // 异步读取录音字节期间若已取消/切换/离页，立即丢弃防止跨会话意外发送
    if (stopGen !== captureGeneration) {
      return null;
    }

    let recognizedText = interimTranscript.trim();
    if (recognizer) {
      if (typeof recognizer.stop === 'function') {
        try {
          const stopped = await recognizer.stop();
          if (typeof stopped === 'string' && stopped.trim().length > 0) {
            recognizedText = stopped.trim();
          }
        } catch {
          // 端侧转写停止异常不影响保留原声
        }
      }
      if (stopGen !== captureGeneration) {
        return null;
      }
      if (!recognizedText && typeof recognizer.transcribeFile === 'function') {
        try {
          const transcribed = await recognizer.transcribeFile(uri, {
            language: recLanguage,
            requireLocalOnly: recLocalOnly,
          });
          if (typeof transcribed === 'string' && transcribed.trim().length > 0) {
            recognizedText = transcribed.trim();
          }
        } catch {
          // 端侧离线文件转写异常不影响保留原声
        }
      }
      if (stopGen !== captureGeneration) {
        return null;
      }
    }

    const mimeType = audioBase64
      ? detectNativeAudioMimeType(audioBase64, uri, ext)
      : normalizeClipMimeType('audio/mp4');

    return {
      audioUri: uri,
      audioBase64,
      mimeType,
      durationSec,
      recognizedText,
      ...(offlineTranscribeSkipped
        ? {
            offlineTranscribeSkipped: true,
            notice:
              '当前设备不支持本机离线语音转写，已保留原声录音，可回放后手动补写或开启在线模式。',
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
    const myPlaybackGen = playbackGeneration;
    let cache = deps.replayCache;
    if (!cache && cleaned.startsWith('file:///') && typeof require === 'function') {
      try {
        const { Paths } = require('expo-file-system') as typeof import('expo-file-system');
        cache = Paths.cache.uri;
      } catch {
        // Environments without a file store cannot resolve device-specific paths.
      }
    }
    if (!replaySource(cleaned, 'native', cache)) {
      options?.onError?.(new Error(REPLAY_UNAVAILABLE));
      return;
    }

    const audioMod = resolveAudio();
    if (!audioMod || typeof audioMod.createAudioPlayer !== 'function') {
      options?.onError?.(
        new Error('当前原生环境未检测到可用的音频播放器，无法回放录音。')
      );
      return;
    }

    await restorePlaybackAudioMode(audioMod);

    // 离页/切换/停止在等待音频模式恢复期间发生时立即中止，绝不继续创建或启动 AudioPlayer
    if (myPlaybackGen !== playbackGeneration) {
      return;
    }

    let settled = false;
    let playerRef: ExpoAudioPlayerWithEvents | null = null;
    const extractPlaybackError = (raw: unknown): Error => {
      if (raw instanceof Error) return raw;
      if (typeof raw === 'string' && raw.trim()) {
        return new Error(raw.trim());
      }
      if (
        raw &&
        typeof raw === 'object' &&
        'message' in raw &&
        typeof (raw as { message?: unknown }).message === 'string' &&
        (raw as { message: string }).message.trim()
      ) {
        return new Error((raw as { message: string }).message.trim());
      }
      return new Error('原生录音回放失败，请重试。');
    };

    const finishWithEnd = () => {
      if (settled) return;
      settled = true;
      if (playerRef && currentPlayer === playerRef) {
        stopAudioPlayback();
      }
      options?.onEnded?.();
    };

    const finishWithError = (err: unknown) => {
      if (settled) return;
      settled = true;
      if (!playerRef || currentPlayer === playerRef) {
        stopAudioPlayback();
      }
      options?.onError?.(extractPlaybackError(err));
    };

    try {
      if (cleaned.startsWith('data:')) {
        const file = await materializeReplay(cleaned);
        if (myPlaybackGen !== playbackGeneration) {
          removePrivateClip(file);
          return;
        }
        currentReplayFile = file;
      }
      const player = audioMod.createAudioPlayer(
        currentReplayFile ?? cleaned
      ) as ExpoAudioPlayerWithEvents;
      playerRef = player;
      currentPlayer = player;
      let hasProgressed = false;
      let lastObservedTime = 0;
      let lastProgressAt = now();
      let lastObservedPlaying = true;

      const armStallWatchdog = () => {
        clearPlayerTimer();
        if (playbackStallTimeoutMs <= 0) return;
        currentPlayerTimer = setTimeout(() => {
          if (
            settled ||
            currentPlayer !== player ||
            myPlaybackGen !== playbackGeneration
          ) {
            return;
          }
          if (!hasProgressed) {
            finishWithError(
              new Error('原生录音加载或播放超时无进展，已跳过该条录音。')
            );
            return;
          }
          if (lastObservedPlaying) {
            finishWithError(
              new Error(
                `原生录音播放进度在 ${lastObservedTime.toFixed(2)}s 处停滞超时，已跳过该条录音。`
              )
            );
          }
        }, playbackStallTimeoutMs);
      };

      if (typeof player.addListener === 'function') {
        currentPlayerSub = player.addListener(
          'playbackStatusUpdate',
          (status) => {
            if (
              settled ||
              currentPlayer !== player ||
              myPlaybackGen !== playbackGeneration
            ) {
              return;
            }
            if (status?.error) {
              finishWithError(status.error);
              return;
            }
            if (
              status?.playbackState === 'failed' ||
              status?.playbackState === 'error'
            ) {
              finishWithError(
                new Error('原生音频播放器进入异常状态，已跳过该条录音。')
              );
              return;
            }
            if (status?.didJustFinish) {
              finishWithEnd();
              return;
            }
            if (typeof status?.playing === 'boolean') {
              lastObservedPlaying = status.playing;
            }
            const currTime =
              typeof status?.currentTime === 'number' &&
              Number.isFinite(status.currentTime)
                ? status.currentTime
                : null;
            // 仅当播放时间真实向前推进（currentTime > lastObservedTime）才刷新进展并重新武装中段停滞看门狗
            if (currTime !== null && currTime > lastObservedTime) {
              lastObservedTime = currTime;
              lastProgressAt = now();
              hasProgressed = true;
              armStallWatchdog();
            } else if (
              status?.playing === true &&
              currTime !== null &&
              currTime <= lastObservedTime &&
              playbackStallTimeoutMs > 0 &&
              now() - lastProgressAt >= playbackStallTimeoutMs
            ) {
              finishWithError(
                new Error(
                  `原生录音播放进度在 ${lastObservedTime.toFixed(2)}s 处停滞，已跳过该条录音。`
                )
              );
              return;
            }
          }
        );
      }

      armStallWatchdog();

      const playReturn = player.play() as unknown;
      if (
        playReturn &&
        typeof playReturn === 'object' &&
        'catch' in playReturn &&
        typeof (playReturn as Promise<unknown>).catch === 'function'
      ) {
        void (playReturn as Promise<unknown>).catch((err) => {
          if (myPlaybackGen !== playbackGeneration) return;
          finishWithError(err);
        });
      }
    } catch (err) {
      if (myPlaybackGen === playbackGeneration) finishWithError(err);
    }
  };

  const speakCoachText = (text: string, options?: SpeakCoachOptions): void => {
    if (!text.trim()) {
      options?.onEnded?.();
      return;
    }

    stopAudioPlayback();
    stopCoachSpeech();

    const speechMod = resolveSpeech();
    if (!speechMod) {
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
      synth: null,
      UtteranceCtor: null,
      nativeSpeech: speechMod as NativeTtsSpeechModuleLike,
      onEnded: options?.onEnded,
      onError: options?.onError,
    });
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

const defaultNativeRecorder = createNativeVoiceClipRecorder();
let overrideRecorder: VoiceClipRecorderController | null = null;

function activeController(): VoiceClipRecorderController {
  return overrideRecorder ?? defaultNativeRecorder;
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
    defaultNativeRecorder.getSpeechRecognitionCapability(),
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
