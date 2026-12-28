import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent, PointerEvent } from 'react';

/** 拖动时只更新预览。松手再交给阅读器定位，以免跨过几十章时反复加载、记录中途进度。 */
export function useReadingProgress(value: number, commit: (value: number) => void, scope: string) {
  const [preview, setPreview] = useState<number | null>(null);
  const drag = useRef<{ pointer?: number; target: number } | null>(null);
  const interrupted = useRef(false);
  const cancel = useCallback(() => {
    if (drag.current) interrupted.current = true;
    drag.current = null;
    setPreview(null);
  }, []);
  useEffect(() => {
    cancel();
    if (typeof window === 'undefined' || typeof document === 'undefined' ||
        typeof window.addEventListener !== 'function') return;
    const onVisibility = () => { if (document.hidden) cancel(); };
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pagehide', cancel);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [scope, cancel]);

  const begin = (pointer?: number) => {
    interrupted.current = false;
    drag.current = { pointer, target: value };
    setPreview(value);
  };
  const change = (target: number) => {
    if (!drag.current || !Number.isFinite(target)) return;
    drag.current.target = target;
    setPreview(target);
  };
  const finish = () => {
    const current = drag.current;
    drag.current = null;
    setPreview(null);
    if (current && current.target !== value) commit(current.target);
  };
  const web = {
    value: preview ?? value,
    onPointerDown(event: PointerEvent<HTMLInputElement>) {
      if (!event.isPrimary) { cancel(); return; }
      if (event.button !== 0) return;
      begin(event.pointerId);
      try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 浏览器会继续原生拖动。 */ }
    },
    onKeyDown: () => { interrupted.current = false; },
    onFocus: () => { interrupted.current = false; },
    onChange(event: ChangeEvent<HTMLInputElement>) {
      const target = Number(event.target.value);
      if (drag.current) change(target);
      else if (!interrupted.current && Number.isFinite(target)) commit(target);
    },
    onPointerUp(event: PointerEvent<HTMLInputElement>) {
      if (drag.current?.pointer === event.pointerId) finish();
    },
    onLostPointerCapture(event: PointerEvent<HTMLInputElement>) {
      if (drag.current?.pointer === event.pointerId) cancel();
    },
    onPointerCancel: cancel,
    onBlur: cancel,
  };
  return { web, preview, begin, change, finish, cancel };
}
