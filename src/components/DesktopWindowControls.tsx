import React, { useCallback, useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Line, Path, Rect } from 'react-native-svg';
import { invokeDesktop, isTauriDesktop } from '../platform/desktopRuntime';

/** 触发无边框窗口拖动（仅在鼠标主键按下且位于 Tauri 桌面端时生效）。 */
export function startDesktopWindowDrag(): void {
  if (!isTauriDesktop()) return;
  void invokeDesktop<void>('window_start_drag').catch(() => {});
}

/** 切换窗口最大化/还原。 */
export function toggleDesktopWindowMaximize(): void {
  if (!isTauriDesktop()) return;
  void invokeDesktop<boolean>('window_toggle_maximize').catch(() => {});
}

interface DesktopWindowButtonsProps {
  /** 深色阅读/暗夜背景时切为浅色图标。 */
  dark?: boolean;
  /** 是否显示柔和胶囊底板（二级页/悬浮态使用）。 */
  pill?: boolean;
}

/**
 * 与「晴语」暖米色朝霞书语风格融为一体的极简窗口控制按钮（最小化 / 最大化还原 / 关闭）。
 * 非 Tauri 环境返回 `null`，对网页和手机端零影响。
 */
export function DesktopWindowButtons({
  dark = false,
  pill = false,
}: DesktopWindowButtonsProps): React.JSX.Element | null {
  const [maximized, setMaximized] = useState(false);
  const [hovered, setHovered] = useState<'min' | 'max' | 'close' | null>(null);
  const desktop = Platform.OS === 'web' && isTauriDesktop();

  const syncMaximized = useCallback(() => {
    if (!desktop) return;
    void invokeDesktop<boolean>('window_is_maximized')
      .then((val) => setMaximized(Boolean(val)))
      .catch(() => {});
  }, [desktop]);

  useEffect(() => {
    if (!desktop) return;
    syncMaximized();
    const win = (globalThis as { window?: { addEventListener?: (e: string, cb: () => void) => void; removeEventListener?: (e: string, cb: () => void) => void } }).window;
    if (!win?.addEventListener) return;
    win.addEventListener('resize', syncMaximized);
    return () => {
      win.removeEventListener?.('resize', syncMaximized);
    };
  }, [desktop, syncMaximized]);

  if (!desktop) return null;

  const iconColor = dark ? '#EAEFE9' : '#3E4A44';
  const subtleHoverBg = dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(25, 94, 71, 0.09)';
  const closeHoverBg = '#E05246';

  const handleMinimize = () => {
    void invokeDesktop<void>('window_minimize').catch(() => {});
  };

  const handleToggleMax = () => {
    void invokeDesktop<boolean>('window_toggle_maximize')
      .then((val) => setMaximized(Boolean(val)))
      .catch(() => {});
  };

  const handleClose = () => {
    void invokeDesktop<void>('window_close').catch(() => {});
  };

  return (
    <View
      style={[
        styles.group,
        pill && (dark ? styles.pillDark : styles.pillLight),
        pill && Platform.OS === 'web'
          ? ({ backdropFilter: 'blur(12px)' } as Record<string, unknown>)
          : null,
      ]}
    >
      <Pressable
        onPress={handleMinimize}
        onHoverIn={() => setHovered('min')}
        onHoverOut={() => setHovered((cur) => (cur === 'min' ? null : cur))}
        accessibilityRole="button"
        accessibilityLabel="最小化窗口"
        style={[
          styles.btn,
          hovered === 'min' && { backgroundColor: subtleHoverBg },
        ]}
      >
        <Svg width={12} height={12} viewBox="0 0 12 12" fill="none">
          <Line
            x1="2.2"
            y1="6.5"
            x2="9.8"
            y2="6.5"
            stroke={iconColor}
            strokeWidth={1.35}
            strokeLinecap="round"
          />
        </Svg>
      </Pressable>

      <Pressable
        onPress={handleToggleMax}
        onHoverIn={() => setHovered('max')}
        onHoverOut={() => setHovered((cur) => (cur === 'max' ? null : cur))}
        accessibilityRole="button"
        accessibilityLabel={maximized ? '还原窗口' : '最大化窗口'}
        style={[
          styles.btn,
          hovered === 'max' && { backgroundColor: subtleHoverBg },
        ]}
      >
        {maximized ? (
          <Svg width={12} height={12} viewBox="0 0 12 12" fill="none">
            <Rect
              x="2"
              y="3.8"
              width="6.2"
              height="6.2"
              rx="1.2"
              stroke={iconColor}
              strokeWidth={1.25}
            />
            <Path
              d="M4 3.8V2.9C4 2.35 4.45 1.9 5 1.9H9.1C9.65 1.9 10.1 2.35 10.1 2.9V7C10.1 7.55 9.65 8 9.1 8H8.2"
              stroke={iconColor}
              strokeWidth={1.25}
              strokeLinecap="round"
            />
          </Svg>
        ) : (
          <Svg width={12} height={12} viewBox="0 0 12 12" fill="none">
            <Rect
              x="2.2"
              y="2.2"
              width="7.6"
              height="7.6"
              rx="1.4"
              stroke={iconColor}
              strokeWidth={1.3}
            />
          </Svg>
        )}
      </Pressable>

      <Pressable
        onPress={handleClose}
        onHoverIn={() => setHovered('close')}
        onHoverOut={() => setHovered((cur) => (cur === 'close' ? null : cur))}
        accessibilityRole="button"
        accessibilityLabel="关闭窗口"
        style={[
          styles.btn,
          hovered === 'close' && { backgroundColor: closeHoverBg },
        ]}
      >
        <Svg width={12} height={12} viewBox="0 0 12 12" fill="none">
          <Path
            d="M2.8 2.8L9.2 9.2M9.2 2.8L2.8 9.2"
            stroke={hovered === 'close' ? '#FFFFFF' : iconColor}
            strokeWidth={1.35}
            strokeLinecap="round"
          />
        </Svg>
      </Pressable>
    </View>
  );
}

/**
 * 专门放在顶栏空白区的纯拖拽热区（按住拖动窗口，双击最大化/还原），
 * 不会拦截任何相邻按钮或导航胶囊的点击事件。
 */
export function DesktopDragSpacer({
  flex = 1,
  height = '100%',
  testID,
}: {
  flex?: number;
  height?: number | `${number}%`;
  testID?: string;
}): React.JSX.Element | null {
  if (Platform.OS !== 'web' || !isTauriDesktop()) return null;
  const webHandlers = {
    onMouseDown: (e: { button?: number; detail?: number }) => {
      if (e?.button !== undefined && e.button !== 0) return;
      if (e?.detail === 2) {
        toggleDesktopWindowMaximize();
        return;
      }
      startDesktopWindowDrag();
    },
  } as Record<string, unknown>;

  return (
    <View
      testID={testID}
      style={{ flex, height, minWidth: 16 }}
      {...webHandlers}
    />
  );
}

/**
 * 无 WideTopHeader 的路由默认独占一行，仅全屏模式悬浮。
 */
export function DesktopFloatingTitlebar({
  dark = false,
  overlay = false,
}: {
  dark?: boolean;
  overlay?: boolean;
}): React.JSX.Element | null {
  if (Platform.OS !== 'web' || !isTauriDesktop()) return null;
  const webHandlers = {
    onMouseDown: (e: { button?: number; detail?: number }) => {
      if (e?.button !== undefined && e.button !== 0) return;
      if (e?.detail === 2) {
        toggleDesktopWindowMaximize();
        return;
      }
      startDesktopWindowDrag();
    },
  } as Record<string, unknown>;

  return (
    <View pointerEvents="box-none" style={[styles.titlebar, overlay && styles.floatingOverlay]}>
      <View style={[styles.dragStrip, overlay && styles.floatingDragStrip]} {...webHandlers} />
      <View pointerEvents="box-none" style={styles.floatingButtonsWrap}>
        <DesktopWindowButtons dark={dark} pill />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  pillLight: {
    backgroundColor: 'rgba(250, 248, 244, 0.78)',
    borderWidth: 0.75,
    borderColor: 'rgba(25, 74, 59, 0.12)',
    borderRadius: 999,
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  pillDark: {
    backgroundColor: 'rgba(20, 24, 27, 0.68)',
    borderWidth: 0.75,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: 999,
    paddingHorizontal: 4,
    paddingVertical: 3,
  },
  btn: {
    width: 30,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titlebar: {
    height: 44,
    flexShrink: 0,
    zIndex: 999,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'flex-end',
  },
  floatingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  dragStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 118,
    height: 44,
  },
  floatingDragStrip: {
    height: 16,
  },
  floatingButtonsWrap: {
    paddingTop: 8,
    paddingRight: 10,
  },
});
