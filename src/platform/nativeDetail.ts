import { useEffect, type RefObject } from 'react';
import { findNodeHandle, Platform } from 'react-native';

type NativeDetail = {
  attach(tag: number, ticket: number, video: boolean): Promise<boolean>;
  detach(ticket: number): Promise<void>;
};

let native: NativeDetail | null | undefined;
let serial = 0;
function detailModule() {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) return null;
  if (native !== undefined) return native;
  try {
    native = (require('expo') as typeof import('expo')).requireOptionalNativeModule<NativeDetail>('QingyuDetail');
  } catch {
    native = null;
  }
  return native;
}
export function supportsNativeDetail() {
  return !!detailModule();
}

// Pass a ticket instead of a second view lookup on disposal. A different episode
// may already own this TextureView by the time React runs the previous cleanup.
export function useNativeDetail(
  ref: RefObject<unknown>, enabled: boolean, kind: 'comic' | 'video', sourceKey: string,
) {
  useEffect(() => {
    if (!enabled || Platform.OS !== 'android' || Number(Platform.Version) < 33) return;
    let ticket = 0;
    const timer = setTimeout(() => {
      const mod = detailModule();
      if (!ref.current || !mod) return;
      try {
        const view = (ref.current as { nativeRef?: RefObject<unknown> }).nativeRef?.current ?? ref.current;
        const tag = findNodeHandle(view as Parameters<typeof findNodeHandle>[0]);
        if (!tag) return;
        ticket = ++serial;
        void mod.attach(tag, ticket, kind === 'video').catch(() => {});
      } catch {
        // The target unmounted during a fast swipe.
      }
    }, kind === 'video' ? 1350 : 480);
    return () => {
      clearTimeout(timer);
      if (ticket) void native?.detach(ticket).catch(() => {});
    };
  }, [ref, enabled, kind, sourceKey]);
}
