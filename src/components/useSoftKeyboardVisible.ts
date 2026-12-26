import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { Keyboard, Platform, type LayoutChangeEvent } from 'react-native';
import { webKeyboardInset } from '../theme/viewport';

function readKeyboardInset(): number {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return 0;
  const editing = document.activeElement?.matches(
    'textarea, input:not([type="checkbox"]):not([type="radio"]), [contenteditable="true"]',
  );
  return webKeyboardInset(window.innerHeight, window.visualViewport, Boolean(editing));
}

const keyboardListeners = new Set<() => void>();
let stopWatching: (() => void) | undefined;

/** Web sheets are fixed portals, so browser focus scrolling can run before they resize. */
function revealFocusedField() {
  const field = document.activeElement;
  if (!(field instanceof HTMLElement) || !readKeyboardInset()) return;
  const rect = field.getBoundingClientRect();
  for (let view = field.parentElement; view; view = view.parentElement) {
    if (view.scrollHeight <= view.clientHeight || !/^(auto|scroll)$/.test(getComputedStyle(view).overflowY)) continue;
    const bounds = view.getBoundingClientRect();
    const gap = 8;
    if (rect.height + 2 * gap > bounds.height) {
      if (rect.bottom < bounds.top + gap || rect.top > bounds.bottom - gap) view.scrollTop += rect.top - bounds.top;
    } else if (rect.bottom > bounds.bottom - gap) {
      view.scrollTop += rect.bottom - bounds.bottom + gap;
    } else if (rect.top < bounds.top + gap) {
      view.scrollTop += rect.top - bounds.top - gap;
    }
    break;
  }
}

function watchKeyboard() {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.visualViewport) return () => {};
  const viewport = window.visualViewport;
  let frame = 0;
  const update = () => {
    keyboardListeners.forEach(listener => listener());
    cancelAnimationFrame(frame);
    if (readKeyboardInset()) frame = requestAnimationFrame(revealFocusedField);
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  window.addEventListener('resize', update);
  document.addEventListener('focusin', update);
  document.addEventListener('focusout', update);
  return () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener('resize', update);
    viewport.removeEventListener('scroll', update);
    window.removeEventListener('resize', update);
    document.removeEventListener('focusin', update);
    document.removeEventListener('focusout', update);
  };
}

function subscribeKeyboard(listener: () => void) {
  if (Platform.OS !== 'web') return () => {};
  keyboardListeners.add(listener);
  if (keyboardListeners.size === 1) stopWatching = watchKeyboard();
  return () => {
    keyboardListeners.delete(listener);
    if (!keyboardListeners.size) {
      stopWatching?.();
      stopWatching = undefined;
    }
  };
}

/** Mobile browsers can shrink only visualViewport, leaving fixed footers behind the IME. */
export function useWebKeyboardInset(): number {
  return useSyncExternalStore(subscribeKeyboard, readKeyboardInset, () => 0);
}

/** Measure the area left inside the keyboard-avoiding view on both native and web. */
export function useModalViewport(height: number, framed: boolean) {
  const inset = useWebKeyboardInset();
  const [available, setAvailable] = useState(0);
  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    const measured = Math.round(nativeEvent.layout.height);
    if (measured > 0) setAvailable(measured);
  }, []);
  // RN Web may already report the visual viewport. Apply the inset to the
  // fixed portal once and cap its content to the resulting visible area.
  const visibleHeight = Math.min(height, available || height);
  return {
    onLayout,
    visibleHeight,
    keyboardPadding: inset > 0 && !framed ? { paddingBottom: inset } : undefined,
  };
}

/** Keep floating actions out of the way while editing on edge-to-edge screens. */
export function useSoftKeyboardVisible() {
  const webInset = useWebKeyboardInset();
  const [visible, setVisible] = useState(() => Platform.OS !== 'web' && Keyboard.isVisible());
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setVisible(false));
    setVisible(Keyboard.isVisible());
    return () => { show.remove(); hide.remove(); };
  }, []);
  return Platform.OS === 'web' ? webInset > 0 : visible;
}
