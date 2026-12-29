import { useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';

const preference = 'lumitalk.comic.clarity.v1';
const listeners = new Set<() => void>();
let enabled: boolean | undefined;
let pressure: ReturnType<typeof AppState.addEventListener> | undefined;

function storage() {
  return Platform.OS === 'web' ? globalThis.localStorage : getNativePrefsStorage();
}

function read() {
  if (enabled === undefined) {
    try { enabled = storage()?.getItem(preference) !== 'off'; } catch { enabled = true; }
  }
  return enabled;
}

function toggle() {
  enabled = !read();
  try { storage()?.setItem(preference, enabled ? 'on' : 'off'); } catch { /* 本次会话仍生效 */ }
  listeners.forEach(notify => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (!pressure && Platform.OS !== 'web') {
    pressure = AppState.addEventListener('memoryWarning', () => {
      // 收到低内存通知时释放额外图层，但不覆盖持久化偏好。
      enabled = false;
      listeners.forEach(listener => listener());
    });
  }
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      pressure?.remove();
      pressure = undefined;
    }
  };
}

/** 阅读设置在书架、在线和离线章节之间共用，不改动取图偏好与页图缓存键。 */
export function useComicClarity() {
  return [useSyncExternalStore(subscribe, read, () => true), toggle] as const;
}
