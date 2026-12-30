import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useAppStore } from '../../state/useAppStore';
import type { ReadingAnchor } from '../../domain/readingAnchor';

export function useReaderAnchor(bookId?: string, sectionCount?: number) {
  const pending = useRef<{ cardId: string; epoch: number; position: ReadingAnchor } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flush = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const latest = pending.current;
    pending.current = null;
    if (!bookId || !latest) return;
    const state = useAppStore.getState();
    const progress = state.readingProgressByBook[bookId];
    if (state.datasetEpoch !== latest.epoch || progress?.cardId !== latest.cardId) return;
    const { paragraphIndex, offset } = latest.position;
    if (paragraphIndex === (progress.readingAnchor?.paragraphIndex ?? 0) &&
        offset === (progress.readingAnchor?.offset ?? 0) &&
        latest.position.pagePercent === progress.readingAnchor?.pagePercent &&
        latest.position.sectionCount === progress.readingAnchor?.sectionCount) return;
    void state.saveBookReadingPosition({ ...progress, readingAnchor: latest.position });
  }, [bookId]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', status => {
      if (status !== 'active') flush();
    });
    globalThis.addEventListener?.('pagehide', flush);
    return () => {
      subscription.remove();
      globalThis.removeEventListener?.('pagehide', flush);
      flush();
    };
  }, [flush]);

  return useCallback((cardId: string, paragraphIndex: number, offset: number, pagePercent?: number) => {
    const position = { paragraphIndex, offset, ...(pagePercent && sectionCount ? { pagePercent, sectionCount } : {}) };
    pending.current = { cardId, epoch: useAppStore.getState().datasetEpoch, position };
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 250);
  }, [flush, sectionCount]);
}
