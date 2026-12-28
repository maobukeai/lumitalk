import { useSyncExternalStore } from 'react';

export interface ReaderStatusBarState {
  /** 是否正处于电子书阅读页接管态 */
  readonly active: boolean;
  /** 当前是否应隐藏系统/模拟状态栏（仅沉浸阅读且未唤出菜单时为 true） */
  readonly hidden: boolean;
  /** 用户偏好：阅读时沉浸隐藏状态栏 */
  readonly hidePref: boolean;
}

const INITIAL_STATE: ReaderStatusBarState = {
  active: false,
  hidden: false,
  hidePref: true,
};

let currentState: ReaderStatusBarState = INITIAL_STATE;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

export function getReaderStatusBarState(): ReaderStatusBarState {
  return currentState;
}

export function setReaderStatusBarState(next: ReaderStatusBarState): void {
  if (
    currentState.active === next.active &&
    currentState.hidden === next.hidden &&
    currentState.hidePref === next.hidePref
  ) {
    return;
  }
  currentState = next;
  emit();
}

export function resetReaderStatusBarState(): void {
  if (!currentState.active && !currentState.hidden) return;
  currentState = INITIAL_STATE;
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useReaderStatusBarState(): ReaderStatusBarState {
  return useSyncExternalStore(subscribe, getReaderStatusBarState, () => INITIAL_STATE);
}
