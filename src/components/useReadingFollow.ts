import { useCallback, useEffect, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { Platform, type ScrollView, type View } from 'react-native';
import { paragraphScrollTarget, type VerticalBox } from '../domain/readingFollow';

type Measurable = Pick<ComponentRef<typeof View>, 'measureInWindow'>;

function measure(view: Measurable | null | undefined) {
  return new Promise<VerticalBox | undefined>(resolve => {
    if (typeof view?.measureInWindow !== 'function') return resolve(undefined);
    view.measureInWindow((_x, top, _w, height) => resolve(height > 0 ? { top, height } : undefined));
  });
}

type Props = {
  scroll: RefObject<ComponentRef<typeof ScrollView> | null>;
  offset: RefObject<number>;
  active: boolean;
  cardId?: string;
  paragraph: number;
  reduced: boolean;
  immersive: boolean;
  layoutKey: string;
};

/** Measure only the highlighted paragraph. Drags always win over in-flight measurements. */
export function useReadingFollow({ scroll, offset, active, cardId, paragraph, reduced, immersive, layoutKey }: Props) {
  const target = useRef<ComponentRef<typeof View>>(null);
  const bar = useRef<ComponentRef<typeof View>>(null);
  const version = useRef(0);
  const moving = useRef(false);
  const manualCard = useRef<string | undefined>(undefined);
  const [freeScroll, setFreeScroll] = useState(false);
  const [locate, setLocate] = useState(0);
  const centered = useRef(0);

  const release = useCallback(() => {
    ++version.current;
    moving.current = false;
    manualCard.current = cardId;
    if (active) setFreeScroll(true);
  }, [active, cardId]);
  const restore = useCallback(() => {
    manualCard.current = undefined;
    setFreeScroll(false);
    setLocate(n => n + 1);
  }, []);

  useEffect(() => {
    if (!active) {
      setFreeScroll(false);
      moving.current = false;
    }
  }, [active]);

  useEffect(() => {
    if (Platform.OS !== 'web' || !cardId) return;
    const element = scroll.current?.getScrollableNode() as unknown as HTMLElement | null;
    if (!element?.addEventListener) return;
    const key = (e: KeyboardEvent) => {
      if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '].includes(e.key)) release();
    };
    element.addEventListener('wheel', release, { passive: true });
    element.addEventListener('touchmove', release, { passive: true });
    element.addEventListener('keydown', key);
    return () => {
      element.removeEventListener('wheel', release);
      element.removeEventListener('touchmove', release);
      element.removeEventListener('keydown', key);
    };
  }, [cardId, release, scroll]);

  useEffect(() => {
    if (!active || !cardId || freeScroll) return;
    const ticket = ++version.current;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const frame = requestAnimationFrame(() => {
      const current = target.current;
      const reader = scroll.current;
      if (!current || !reader) return;
      const viewport = reader.getNativeScrollRef();
      void Promise.all([measure(viewport), measure(current), measure(bar.current)]).then(([box, text, controls]) => {
        if (ticket !== version.current || !box || !text || current !== target.current || reader !== scroll.current) return;
        const y = paragraphScrollTarget(box, text, offset.current, controls?.top, locate !== centered.current);
        centered.current = locate;
        if (y === null) return;
        moving.current = true;
        reader.scrollTo({ y, animated: !reduced });
        settle = setTimeout(() => { moving.current = false; }, reduced ? 140 : 650);
      });
    });
    return () => {
      ++version.current;
      cancelAnimationFrame(frame);
      if (settle) clearTimeout(settle);
      moving.current = false;
    };
  }, [active, cardId, paragraph, reduced, layoutKey, immersive, freeScroll, locate, scroll, offset]);

  return { target, bar, moving, manualCard, freeScroll, release, restore };
}
