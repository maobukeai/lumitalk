/**
 * 晴语（LumiTalk）跨平台「按住说话」录音与回放引擎共享类型与常量。
 *
 * 独立于 `voiceClipRecorder.ts` 与 `voiceClipRecorder.web.ts` 之外，
 * 避免 Metro Web 解析 `./voiceClipRecorder` 时发生自引用循环。
 */

import type { VoiceAudioMimeType } from '../domain/types';

export interface RecordedVoiceClip {
  /** 可直接播放的音频地址（Web 为 Data URL 或持久化 idb-clip://；原生为 file://...） */
  audioUri: string;
  /** 纯 Base64 音频内容（供 turn_audio 分段提交或内联持久化） */
  audioBase64?: string;
  /** 规范化音频 MIME 类型 */
  mimeType: VoiceAudioMimeType;
  /** 录音时长（单位秒，四舍五入至少 1 秒） */
  durationSec: number;
  /** 录音期间由端侧语音识别产出的文本（无端侧 STT 时为空字符串） */
  recognizedText: string;
  /** 当调用方要求 requireLocalOnly=true 但当前环境不支持真正离线转写时为 true（仅保留原声，绝不走云端 STT） */
  offlineTranscribeSkipped?: boolean;
  /** 诚实提示信息（例如无法离线转写时提醒回放原声并手动补写或开启在线模式） */
  notice?: string;
}

export interface StartHoldRecordingOptions {
  language?: string;
  /** 为 true 时禁止调用可能上传音频至浏览器云端服务的默认 SpeechRecognition（仅当支持 processLocally 时才启用本机识别） */
  requireLocalOnly?: boolean;
  onInterimTranscript?: (text: string) => void;
  onError?: (err: Error) => void;
}

export interface PlayAudioOptions {
  onEnded?: () => void;
  onError?: (err: Error) => void;
}

export interface SpeakCoachOptions {
  language?: string;
  rate?: number;
  pitch?: number;
  voiceId?: string | null;
  requireLocalVoiceOnly?: boolean;
  skipSanitize?: boolean;
  respectAutoSpeak?: boolean;
  onEnded?: () => void;
  onError?: (err: Error) => void;
}

export type SpeechRecognitionCapabilityMode =
  | 'web_speech'
  | 'native_stt'
  | 'record_only';

export interface SpeechRecognitionCapability {
  supported: boolean;
  mode: SpeechRecognitionCapabilityMode;
  label: string;
  detail: string;
  /** 可选原因说明（向后兼容旧调用方） */
  reason?: string;
  /** 第 1 档：当前环境是否具备麦克风录音能力 */
  canRecordAudio: boolean;
  /** 第 2 档：是否具备真正离线/本机语音转文字能力（严禁把依赖浏览器/系统云端的 STT 标为 true） */
  canOfflineTranscribe: boolean;
  /** 语音转写是否需要联网发送音频给浏览器/系统服务 */
  requiresNetworkForStt: boolean;
}

export interface VoiceClipRecorderController {
  readonly isRecording: boolean;
  getSpeechRecognitionCapability?(): SpeechRecognitionCapability;
  startHoldRecording(options?: StartHoldRecordingOptions): Promise<void>;
  stopHoldRecording(): Promise<RecordedVoiceClip | null>;
  cancelHoldRecording(): Promise<void>;
  playAudioUri(uri: string, options?: PlayAudioOptions): Promise<void>;
  stopAudioPlayback(): void;
  speakCoachText(text: string, options?: SpeakCoachOptions): void;
  stopCoachSpeech(): void;
  stopAll(): Promise<void>;
}

export interface VoiceClipRecorderWithCapability
  extends VoiceClipRecorderController {
  getSpeechRecognitionCapability(): SpeechRecognitionCapability;
}

/** 小于 512KiB 的 Web 录音转 Data URL，大于等于 512KiB 写入独立 IndexedDB 音频库（idb-clip://）确保刷新/重开仍可回放 */
export const MAX_INLINE_AUDIO_BYTES = 512 * 1024;
export const IDB_AUDIO_CLIP_SCHEME = 'idb-clip://';
export const IDB_AUDIO_CLIPS_DB_NAME = 'lumitalk_audio_clips_v1';
export const IDB_AUDIO_CLIPS_STORE_NAME = 'clips';

/** History and backups are data. Never pass URLs to a player that could
 * open remote resources. Only this device's cached recordings are replayable. */
export function replaySource(uri: string, platform: 'web' | 'native', cache?: string): boolean {
  if (/^data:audio\/(?:webm|mp4|m4a|wav|aac|mpeg|ogg|mp3);base64,/i.test(uri)) {
    const start = uri.indexOf(',') + 1;
    return uri.length > start && uri.length - start <= 2_000_000 &&
      /^[a-zA-Z0-9+/]+={0,2}$/.test(uri.slice(start));
  }
  if (platform === 'web') return /^idb-clip:\/\/[a-zA-Z0-9:._-]{1,160}$/.test(uri);
  if (!cache || !uri.startsWith('file:///')) return false;
  const root = cache.replace(/\/+$/, '') + '/';
  if (!uri.startsWith(root)) return false;
  return /^(?:(?:Audio|ExpoAudio)\/)?[\w-]+\.(?:m4a|mp4|aac|mp3|wav|webm|ogg|3gp|caf)$/i.test(uri.slice(root.length));
}

export const REPLAY_UNAVAILABLE = '这段原声在当前设备上不可用，可以查看文字记录。';

/** 将浏览器/原生容器 MIME 类型规范化为领域层 VoiceAudioMimeType */
export function normalizeClipMimeType(
  rawMime?: string | null
): VoiceAudioMimeType {
  const base = (rawMime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (base === 'audio/webm') return 'audio/webm';
  if (base === 'audio/mp4' || base === 'audio/m4a' || base === 'audio/x-m4a') {
    return 'audio/mp4';
  }
  if (base === 'audio/aac' || base === 'audio/x-aac') return 'audio/aac';
  if (base === 'audio/wav' || base === 'audio/x-wav' || base === 'audio/wave') {
    return 'audio/wav';
  }
  if (base === 'audio/mpeg' || base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/pcm') return 'audio/pcm';
  return 'audio/webm';
}

/** 计算录音时长（单位秒，四舍五入至少 1 秒、上限 3600 秒） */
export function computeClipDurationSec(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 1;
  return Math.max(1, Math.min(3600, Math.round(durationMs / 1000)));
}
