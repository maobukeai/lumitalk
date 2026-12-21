/**
 * 原生平台（iOS / Android）及 Node 环境的原生模块动态加载器。
 *
 * Web 端由 Metro 按平台后缀自动解析同目录 `nativeModules.web.ts`，
 * 避免字面量 `require('expo-sqlite')`（依赖 wa-sqlite.wasm）与
 * `require('expo-secure-store')` 被静态打包进 Web bundle。
 */

import type { ExpoSqliteLike } from '../infrastructure/database/sqliteRepository';
import type { ExpoSecureStoreLike } from '../infrastructure/storage/secretStore';

interface ExpoSqliteModuleLike {
  openDatabaseSync?: (name: string) => ExpoSqliteLike;
  openDatabaseAsync?: (name: string) => Promise<ExpoSqliteLike>;
}

export function tryLoadNativeSqliteDb(dbName: string): ExpoSqliteLike | null {
  try {
    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-sqlite') as ExpoSqliteModuleLike;
      if (typeof mod.openDatabaseSync === 'function') {
        return mod.openDatabaseSync(dbName);
      }
    }
  } catch {
    // 非原生环境或测试环境不可用时由调用方回退
  }
  return null;
}

export interface ExpoAudioRecorderLike {
  readonly isRecording?: boolean;
  readonly uri: string | null;
  prepareToRecordAsync(options?: Record<string, unknown>): Promise<void>;
  record(options?: Record<string, unknown>): void;
  stop(): Promise<void>;
  pause?(): void;
  release?(): void;
}

export interface ExpoAudioPlayerLike {
  play(): void;
  pause(): void;
  replace?(source: string | { uri: string }): void;
  remove(): void;
}

export interface ExpoAudioModuleLike {
  requestRecordingPermissionsAsync(): Promise<{
    granted: boolean;
    status?: string;
  }>;
  getRecordingPermissionsAsync?(): Promise<{
    granted: boolean;
    status?: string;
  }>;
  setAudioModeAsync?(mode: Record<string, unknown>): Promise<void>;
  createAudioPlayer?(
    source?: string | { uri: string } | null
  ): ExpoAudioPlayerLike;
  RecordingPresets?: {
    HIGH_QUALITY?: Record<string, unknown>;
    LOW_QUALITY?: Record<string, unknown>;
  };
  AudioModule?: {
    AudioRecorder?: new (
      options: Record<string, unknown>
    ) => ExpoAudioRecorderLike;
  };
}

export interface ExpoSpeechModuleLike {
  speak(
    text: string,
    options?: {
      language?: string;
      rate?: number;
      pitch?: number;
      onDone?: () => void;
      onError?: () => void;
    }
  ): void;
  stop(): Promise<void> | void;
}

export function tryLoadNativeSecureStore(): ExpoSecureStoreLike | null {
  try {
    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-secure-store') as ExpoSecureStoreLike;
      if (
        typeof mod.getItemAsync === 'function' &&
        typeof mod.setItemAsync === 'function' &&
        typeof mod.deleteItemAsync === 'function'
      ) {
        return mod;
      }
    }
  } catch {
    // 非原生环境安全降级
  }
  return null;
}

export function tryLoadNativeAudio(): ExpoAudioModuleLike | null {
  try {
    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-audio') as ExpoAudioModuleLike;
      if (typeof mod?.requestRecordingPermissionsAsync === 'function') {
        return mod;
      }
    }
  } catch {
    // 非原生环境或测试环境不可用时安全降级
  }
  return null;
}

export function tryLoadNativeSpeech(): ExpoSpeechModuleLike | null {
  try {
    if (typeof require === 'function') {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('expo-speech') as ExpoSpeechModuleLike;
      if (
        typeof mod?.speak === 'function' &&
        typeof mod?.stop === 'function'
      ) {
        return mod;
      }
    }
  } catch {
    // 非原生环境安全降级
  }
  return null;
}
