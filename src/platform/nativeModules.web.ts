/**
 * Web 端专用原生模块加载器（Metro `.web.ts` 平台解析目标）。
 *
 * Web 运行时使用 `IndexedDbRepository` + `MemorySecretStore`，
 * 零引用 `expo-sqlite` 与 `expo-secure-store`，确保不会将原生模块或 wasm 资源打入 Web bundle。
 */

import type { ExpoSqliteLike } from '../infrastructure/database/sqliteRepository';
import type { ExpoSecureStoreLike } from '../infrastructure/storage/secretStore';
import type {
  ExpoAudioModuleLike,
  ExpoSpeechModuleLike,
} from './nativeModules';

export function tryLoadNativeSqliteDb(_dbName: string): ExpoSqliteLike | null {
  return null;
}

export function tryLoadNativeSecureStore(): ExpoSecureStoreLike | null {
  return null;
}

export function tryLoadNativeAudio(): ExpoAudioModuleLike | null {
  return null;
}

export function tryLoadNativeSpeech(): ExpoSpeechModuleLike | null {
  return null;
}
