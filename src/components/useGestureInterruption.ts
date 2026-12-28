import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

/** 系统手势、通知栏与切后台都可能吞掉松手事件。只取消交互，不执行轻点或提交拖动。 */
export function useGestureInterruption(cancel: () => void, scope?: string | boolean) {
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  const lastScope = useRef(scope);
  useEffect(() => {
    if (lastScope.current === scope) return;
    lastScope.current = scope;
    cancelRef.current();
  }, [scope]);
  useEffect(() => {
    const interrupt = () => cancelRef.current();
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || typeof document === 'undefined') return;
      const onVisibility = () => { if (document.hidden) interrupt(); };
      window.addEventListener('blur', interrupt);
      window.addEventListener('pagehide', interrupt);
      document.addEventListener('visibilitychange', onVisibility);
      return () => {
        window.removeEventListener('blur', interrupt);
        window.removeEventListener('pagehide', interrupt);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }
    const change = AppState.addEventListener('change', state => { if (state !== 'active') interrupt(); });
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', interrupt) : null;
    return () => { change.remove(); blur?.remove(); };
  }, []);
}
