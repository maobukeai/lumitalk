import React, { createContext, useCallback, useContext, useEffect, useId, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

interface RootOverlayEntry {
  id: string;
  zIndex: number;
  node: React.ReactNode;
}

interface RootOverlayContextValue {
  mount: (id: string, node: React.ReactNode, zIndex: number) => void;
  unmount: (id: string) => void;
}

const RootOverlayContext = createContext<RootOverlayContextValue | null>(null);

/**
 * 根级非 Modal 全屏覆层宿主（挂在 MainActivity / 根视图树内，而非 Android 独立 Dialog）：
 * - 彻底解决 Android `<Modal>` 进入画中画（PiP）时隐藏自身或露出底层页面的系统级冲突；
 * - 完美适配 Web 端 400px 手机预览框与 Tauri 桌面窗，不会冲出手机边框。
 */
export function RootOverlayPortalProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [entries, setEntries] = useState<RootOverlayEntry[]>([]);

  const mount = useCallback((id: string, node: React.ReactNode, zIndex: number) => {
    setEntries((prev) => {
      const idx = prev.findIndex((item) => item.id === id);
      if (idx >= 0) {
        const next = prev.slice();
        next[idx] = { id, node, zIndex };
        return next;
      }
      return [...prev, { id, node, zIndex }];
    });
  }, []);

  const unmount = useCallback((id: string) => {
    setEntries((prev) => {
      if (!prev.some((item) => item.id === id)) return prev;
      return prev.filter((item) => item.id !== id);
    });
  }, []);

  const value = useMemo(() => ({ mount, unmount }), [mount, unmount]);
  const sortedEntries = useMemo(
    () => (entries.length <= 1 ? entries : [...entries].sort((a, b) => a.zIndex - b.zIndex)),
    [entries]
  );

  return (
    <RootOverlayContext.Provider value={value}>
      {children}
      {sortedEntries.map((entry) => (
        <View
          key={entry.id}
          style={[StyleSheet.absoluteFill, styles.portalLayer, { zIndex: entry.zIndex }]}
          pointerEvents="box-none"
        >
          {entry.node}
        </View>
      ))}
    </RootOverlayContext.Provider>
  );
}

/**
 * 将全屏播放器等需要参与系统 PiP 的覆层挂载到应用根节点；
 * 若在单测或孤立上下文中无 Provider，则安全降级为原位渲染。
 */
export function RootOverlayPortal({
  children,
  zIndex = 60,
}: {
  children: React.ReactNode;
  zIndex?: number;
}): React.JSX.Element | null {
  const ctx = useContext(RootOverlayContext);
  const id = useId();

  useEffect(() => {
    if (!ctx) return;
    ctx.mount(id, children, zIndex);
  }, [ctx, id, children, zIndex]);

  useEffect(() => {
    if (!ctx) return;
    return () => {
      ctx.unmount(id);
    };
  }, [ctx, id]);

  if (!ctx) {
    return (
      <View style={[StyleSheet.absoluteFill, styles.portalLayer, { zIndex }]} pointerEvents="box-none">
        {children}
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  portalLayer: {
    elevation: 40,
  },
});
