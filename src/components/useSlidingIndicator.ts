import { useCallback, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { Animated, Platform, type LayoutChangeEvent, type View } from 'react-native';

/** Track logical (unscaled) width when a tab bar moves between layout containers. */
export function useIndicatorTrack(count: number, inset = 0) {
  const [width, setWidth] = useState(0);
  const update = useCallback((value: number) => {
    if (value > 0) setWidth(prev => Math.abs(value - prev) < 0.5 ? prev : value);
  }, []);
  const onLayout = useCallback((event: LayoutChangeEvent) => update(event.nativeEvent.layout.width), [update]);
  const disconnect = useRef<(() => void) | null>(null);
  const ref = useCallback((node: ComponentRef<typeof View> | null) => {
    disconnect.current?.();
    disconnect.current = null;
    if (!node) return;
    const element = node as unknown as HTMLElement;
    if (typeof ResizeObserver === 'undefined') {
      const measure = () => update(element.offsetWidth);
      const frame = window.requestAnimationFrame(measure);
      window.addEventListener('resize', measure);
      disconnect.current = () => {
        window.cancelAnimationFrame(frame);
        window.removeEventListener('resize', measure);
      };
      return;
    }
    // 挂载 ref 时读取 offsetWidth 会强制整页同步布局。首次布局和容器变化共用浏览器提供的未缩放尺寸。
    const observer = new ResizeObserver(([entry]) => {
      if (entry) update(entry.borderBoxSize?.[0]?.inlineSize ?? element.offsetWidth);
    });
    observer.observe(element, { box: 'border-box' });
    disconnect.current = () => observer.disconnect();
  }, [update]);
  return {
    slotWidth: count > 0 ? Math.max(0, width - inset * 2) / count : 0,
    trackProps: Platform.OS === 'web' ? { ref } : { onLayout },
  };
}

/** Keep the same animated node across breakpoints. Only selection changes should glide. */
export function useSlidingIndicator(index: number, slotWidth: number, reduceMotion: boolean) {
  const [position] = useState(() => new Animated.Value(index * slotWidth));
  const previous = useRef({ index, slotWidth });

  useLayoutEffect(() => {
    const target = index * slotWidth;
    const resize = previous.current.slotWidth !== slotWidth;
    const changed = previous.current.index !== index;
    previous.current = { index, slotWidth };
    if (reduceMotion || resize || !changed || !slotWidth) {
      position.setValue(target);
      return;
    }
    const slide = Animated.spring(position, {
      toValue: target,
      damping: 25,
      stiffness: 320,
      mass: 0.78,
      useNativeDriver: Platform.OS !== 'web',
      isInteraction: false,
    });
    slide.start();
    return () => slide.stop();
  }, [index, position, reduceMotion, slotWidth]);

  return position;
}
