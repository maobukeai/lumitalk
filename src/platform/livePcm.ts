/** 单声道 PCM16 LE。每次开放麦克风分配新的 id，丢弃上一通迟到的音频。 */
export interface LivePcmModule {
  localVoiceIds?(): Promise<string[]>;
  readLocal?(id: string, text: string, voice: string, rate: number): Promise<string>;
  stopLocalReading?(id: string): void;
  supportedAbis?(): string[];
  setSpeaker?(id: number, enabled: boolean): Promise<boolean>;
  startInput(id: number): Promise<void>;
  stopInput(id: number): Promise<void>;
  enqueue(id: number, pcm24: string): void;
  interrupt(id: number): void;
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
