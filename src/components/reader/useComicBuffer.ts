import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { advanceComicPage, getComicConnection, planComicWindow, type ComicConnection } from './comicBuffer';
import type { ComicPageRef } from './comicManifest';

const noPages: ComicPageRef[] = [];

/** 恢复到上次页码之前，不能用上一话的图片或默认的第 1 页启动预载。 */
export function useComicPageList(key: string) {
  const [loaded, setLoaded] = useState<{ key: string; pages: ComicPageRef[] }>();
  const setPages = useCallback((pages: ComicPageRef[]) => setLoaded({ key, pages }), [key]);
  return { pages: loaded?.key === key ? loaded.pages : noPages, setPages };
}

/** 翻页速度和页码同时更新，跳页、回退或切换章节时清空快翻记录。 */
export function useComicPageTurn() {
  const [turn, setTurn] = useState({ index: 0, at: 0, bytes: 0, rapid: false });
  const goToPage = useCallback((index: number, forwardAt = 0, measured = 0) => {
    setTurn((previous) => previous.index === index && !previous.at
      ? previous : advanceComicPage(previous, index, forwardAt, measured));
  }, []);
  return [turn, goToPage] as const;
}

export function useComicConnection(dataSaver = false): ComicConnection {
  const [connection, setConnection] = useState(getComicConnection);
  useEffect(() => {
    const update = () => setConnection(getComicConnection());
    if (Platform.OS === 'web') {
      const info = (globalThis.navigator as { connection?: EventTarget } | undefined)?.connection;
      document.addEventListener('visibilitychange', update);
      info?.addEventListener?.('change', update);
      return () => {
        document.removeEventListener('visibilitychange', update);
        info?.removeEventListener?.('change', update);
      };
    }
    const listener = AppState.addEventListener('change', (state) => {
      setConnection(state === 'active' ? getComicConnection() : 'paused');
    });
    const pressure = AppState.addEventListener('memoryWarning', () => {
      setConnection((current) => current === 'normal' ? 'limited' : current);
    });
    return () => {
      listener.remove();
      pressure.remove();
    };
  }, []);
  return dataSaver && connection === 'normal' ? 'limited' : connection;
}

export function useComicWindow(options: Omit<Parameters<typeof planComicWindow>[0], 'native' | 'settled' | 'deviceMemory'>) {
  const [settled, setSettled] = useState(() => new Map<string, number>());
  const { chapterKey, total, displayIndices, nextKey, nextCount, strip, spread, hinted, paced, reverse, connection, rapidBytes, canKeepFile } = options;
  const slots = useMemo(() => planComicWindow({
    chapterKey, total, displayIndices, nextKey, nextCount, strip, spread, hinted, paced, reverse, connection, rapidBytes, canKeepFile, settled,
    native: Platform.OS !== 'web',
    deviceMemory: Platform.OS === 'web'
      ? (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory : undefined,
  }), [chapterKey, total, displayIndices, nextKey, nextCount, strip, spread, hinted, paced, reverse, connection, rapidBytes, canKeepFile, settled]);

  useEffect(() => {
    // 节点卸载后不能再用之前的完成标记放行一整批请求，尤其是快速回翻时。
    const mounted = new Set(slots.map(({ key }) => key));
    if ([...settled.keys()].every((key) => mounted.has(key))) return;
    setSettled((old) => new Map([...old].filter(([key]) => mounted.has(key))));
  }, [slots, settled]);

  const onSettled = useCallback((key: string, width?: number, height?: number) => {
    const cost = width && height && width > 0 && height > 0 ? width * height * 4 : 0;
    setSettled((prev) => {
      if (prev.get(key) === cost) return prev;
      const next = new Map(prev);
      next.set(key, cost);
      // 记录仅用作调度，图片本身由窗口内已挂载的节点持有。
      while (next.size > 24) next.delete(next.keys().next().value!);
      return next;
    });
  }, []);
  const currentBytes = displayIndices.length === 1 ? settled.get(chapterKey + ':' + displayIndices[0]) : undefined;
  // 大图只能同时解码少量页面。只用屏内或连续前翻测得的大小提示文件队列。
  const measuredBytes = Math.max(0, rapidBytes ?? 0, ...displayIndices.map(index => settled.get(chapterKey + ':' + index) ?? 0));
  return { slots, onSettled, currentBytes, measuredBytes };
}
