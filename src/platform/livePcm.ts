/** 单声道 PCM16 LE。每次开放麦克风分配新的 id，丢弃上一通迟到的音频。 */
export interface LivePcmModule {
  localVoiceIds?(): Promise<string[]>;
  readLocal?(id: string, text: string, voice: string, rate: number): Promise<string>;
  stopLocalReading?(id: string): void;
  supportedAbis?(): string[];
  canRequestPackageInstalls?(): boolean;
  openInstallUnknownAppsSettings?(): boolean;
  sha256File?(fileUri: string): Promise<string | null>;
  installApk?(fileUri: string): Promise<'opened' | 'permission_required' | 'error'>;
  getWindowBrightness?(): Promise<number>;
  setWindowBrightness?(value: number): Promise<boolean>;
  resetWindowBrightness?(): Promise<boolean>;
  setSpeaker?(id: number, enabled: boolean): Promise<boolean>;
  startInput(id: number): Promise<void>;
  stopInput(id: number): Promise<void>;
  enqueue(id: number, pcm24: string): void;
  /** Returns whether the native playback queue accepted this PCM16 chunk. */
  enqueueTracked?(id: number, pcm24: string): boolean;
  /** 24 kHz mono frames played by AudioTrack since the last flush, or -1 if unavailable. */
  playedFrames?(id: number): number;
  interrupt(id: number): void;
  /** Stops, reads the old playback cursor, then flushes atomically. Returns -1 if unavailable. */
  interruptAndGetPlayedFrames?(id: number): number;
  close(id: number): Promise<void>;
  addListener(
    name: 'onPcm' | 'onAudioFailure' | 'onOutputChange',
    handler: (event: { id: number; data?: string; code?: string }) => void
  ): { remove(): void };
}

export function loadLivePcm(): LivePcmModule | null {
  try {
    const { requireOptionalNativeModule } = require('expo') as typeof import('expo');
    return requireOptionalNativeModule<LivePcmModule>('QingyuVoice');
  } catch {
    // 单元测试、Expo Go 和旧二进制没有双工录音模块。
    return null;
  }
}
