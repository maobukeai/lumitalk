import { useEffect, useRef } from 'react';
import { Animated, Easing, Platform } from 'react-native';
import { useReduceMotion } from '../ScreenShell';
import { useGestureInterruption } from '../useGestureInterruption';
import type { ComicReadingDirection } from './comicManifest';
import { comicDragAxis, comicSwipeStep, type ComicContact } from './comicPageGesture';

type Point = { pageX: number; pageY: number };
type Touch = { nativeEvent: { touches: ArrayLike<Point>; changedTouches: ArrayLike<Point> } };
const point = (p: Point): ComicContact => ({ x: p.pageX, y: p.pageY, at: Date.now() });

/** 复用预载的页图，拖动时只改位移。切页与点按互斥，双指操作交还给系统。 */
export function useComicPageSwipe(
  enabled: boolean, width: number, direction: ComicReadingDirection, step: (delta: 1 | -1) => void,
) {
  const reduceMotion = useReduceMotion();
  const translateX = useRef(new Animated.Value(0)).current;
  const first = useRef<ComicContact | null>(null);
  const axis = useRef<'x' | 'y' | null>(null);
  const blockedUntil = useRef(0);

  useEffect(() => {
    first.current = null;
    axis.current = null;
    translateX.setValue(0);
    return () => translateX.stopAnimation();
  }, [enabled, width, direction, translateX]);

  const settle = (entry?: number) => {
    if (reduceMotion) { translateX.setValue(0); return; }
    if (entry !== undefined) translateX.setValue(entry);
    Animated.timing(translateX, {
      toValue: 0, duration: 145, easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    }).start();
  };
  const cancel = () => {
    first.current = null;
    if (axis.current === 'x') settle();
    axis.current = null;
    blockedUntil.current = Date.now() + 360;
  };
  useGestureInterruption(() => {
    if (first.current) cancel();
  });
  const handlers = {
    onTouchStart({ nativeEvent: e }: Touch) {
      if (!enabled) return;
      if (e.touches.length !== 1) { cancel(); return; }
      const start = point(e.touches[0]!);
      blockedUntil.current = 0;
      axis.current = null;
      first.current = start;
    },
    onTouchMove({ nativeEvent: e }: Touch) {
      if (!enabled || !first.current) return;
      if (e.touches.length !== 1) { cancel(); return; }
      const here = e.touches[0]!;
      const dx = here.pageX - first.current.x;
      axis.current ??= comicDragAxis(dx, here.pageY - first.current.y);
      if (!axis.current) return;
      blockedUntil.current = Date.now() + 360;
      if (axis.current === 'x' && !reduceMotion) {
        translateX.setValue(Math.sign(dx) * Math.min(46, Math.abs(dx) * 0.32));
      }
    },
    onTouchEnd({ nativeEvent: e }: Touch) {
      if (!enabled || !first.current) return;
      if (e.touches.length || !e.changedTouches[0]) { cancel(); return; }
      const start = first.current;
      first.current = null;
      const end = point(e.changedTouches[0]);
      const intent = axis.current ?? comicDragAxis(end.x - start.x, end.y - start.y);
      axis.current = null;
      if (!intent) return;
      blockedUntil.current = Date.now() + 360;
      if (intent !== 'x') return;
      const delta = comicSwipeStep(start, end, width, direction);
      if (delta === null) { settle(); return; }
      step(delta);
      settle(end.x < start.x ? 24 : -24);
    },
    onTouchCancel: cancel,
  };
  return {
    handlers: enabled ? handlers : {},
    style: { transform: [{ translateX }] },
    ignoreTap: () => enabled && (axis.current !== null || Date.now() < blockedUntil.current),
  };
}
