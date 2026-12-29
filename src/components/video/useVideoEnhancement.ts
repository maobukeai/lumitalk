import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';
import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';
import { supportsNativeDetail } from '../../platform/nativeDetail';

const key = 'lumitalk.video.enhance.v1';
const subscribers = new Set<() => void>();
let enabled: boolean | undefined;

function storage() {
  return Platform.OS === 'web' ? globalThis.localStorage : getNativePrefsStorage();
}

export function canEnhanceVideo() {
  return Platform.OS === 'web'
    ? typeof WebGL2RenderingContext !== 'undefined' && typeof HTMLVideoElement !== 'undefined' &&
      'requestVideoFrameCallback' in HTMLVideoElement.prototype
    : supportsNativeDetail();
}

function get() {
  if (enabled === undefined) {
    try { enabled = storage()?.getItem(key) !== 'off'; }
    catch { enabled = true; }
  }
  return enabled;
}
function change(next: boolean) {
  enabled = next;
  try { storage()?.setItem(key, next ? 'on' : 'off'); } catch { /* session only */ }
  subscribers.forEach(notify => notify());
}
function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}

export function useVideoEnhancement(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, get, () => true), change];
}

// Explicit opt-in for illustrated content. Do not carry this into future visits.
let anime = false;
function setAnime(value: boolean) {
  anime = value;
  subscribers.forEach(notify => notify());
}
export function useAnimeUpscale(): [boolean, (on: boolean) => void] {
  return [useSyncExternalStore(subscribe, () => anime, () => false), setAnime];
}
