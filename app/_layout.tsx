import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  AppState,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  SafeAreaFrameContext,
  SafeAreaInsetsContext,
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { AppUpdateModal } from '../src/components/AppUpdateModal';
import { AppLaunch } from '../src/components/launch/AppLaunch';
import {
  MOBILE_WEB_FRAME_BREAKPOINT,
  MOBILE_WEB_FRAME_MAX_HEIGHT,
  MOBILE_WEB_FRAME_WIDTH,
  ToastBanner,
  getFramedWebMobileSpec,
  resolveFramedWebMobileScale,
  useResponsiveLayout,
} from '../src/components/ScreenShell';
import { useAppStore } from '../src/state/useAppStore';
import { AppearanceStatusPreview, syncWebUiThemeDocument, useAppTheme } from '../src/components/useAppTheme';
import { syncAndroidLaunch, syncWebIcon } from '../src/platform/appearanceIcon';
import { useWebKeyboardInset } from '../src/components/useSoftKeyboardVisible';
import { DesktopFloatingTitlebar } from '../src/components/DesktopWindowControls';
import { RootOverlayPortalProvider } from '../src/components/RootOverlayPortal';
import { useReaderStatusBarState } from '../src/components/reader/readerStatusBarController';
import { isRealtimeVoiceTransport } from '../src/domain/types';
import { isTauriDesktop } from '../src/platform/desktopRuntime';
import { attachWebControlKeys } from '../src/platform/webControlKeys';

// 浏览器路由还在下载页面模块时，就可以读取本地数据库和源配置。
// 放在微任务中，避免在 React 解析路由组件时同步修改状态。
function bootstrapIfNeeded() {
  const state = useAppStore.getState();
  if (!state.initialized && !state.loading) void state.bootstrap();
}

let initialPage: Promise<unknown> | undefined;
let directWebTab = false;
if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof window !== 'undefined' &&
    !(typeof process !== 'undefined' && process.env?.VITEST)) {
  void Promise.resolve().then(bootstrapIfNeeded);
  // 浏览器已知目标页，布局和页面可以同时取回，避免嵌套路由逐层发起网络请求。
  const path = window.location.pathname.replace(/^\/(?:\(tabs\)\/?)?/, '').replace(/\/$/, '');
  if (['', 'speak', 'store', 'knowledge', 'care'].includes(path)) {
    const modules: Promise<unknown>[] = [import('./(tabs)/_layout')];
    if (path === '') {
      modules.push(import('./index'), import('./(tabs)/index'));
    }
    const page = path === 'store' ? import('./(tabs)/store')
      : path === 'knowledge' ? import('./(tabs)/knowledge')
      : path === 'care' ? import('./(tabs)/care')
      : import('./(tabs)/speak');
    initialPage = Promise.allSettled([...modules, page]);
    directWebTab = path !== '';
  }
}

interface BrowserDocumentLike {
  visibilityState?: string;
  addEventListener(event: string, listener: () => void): void;
  removeEventListener(event: string, listener: () => void): void;
}

interface BrowserWindowLike {
  addEventListener(event: string, listener: () => void): void;
  removeEventListener(event: string, listener: () => void): void;
}

export function getMsUntilNextLocalMidnight(now: Date = new Date()): number {
  // 对齐下一个本地午夜 00:00:01（加 1 秒缓冲，避开 23:59:59.999 边界抖动）
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    1,
    0
  );
  return Math.max(1000, nextMidnight.getTime() - now.getTime());
}

function formatStatusClock(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function useDarkReadingSurface(previewDark?: boolean): boolean {
  const pathname = usePathname();
  const night = useAppStore(s => s.readerNightMode);
  const uiTheme = useAppStore(s => s.uiTheme);
  if (pathname === '/appearance' && previewDark !== undefined) return previewDark;
  return pathname.startsWith('/book/') ? night : uiTheme === 'obsidian';
}

function AppStatusBar({ previewDark }: { previewDark?: boolean }) {
  const pathname = usePathname();
  const readerStatusBar = useReaderStatusBarState();
  const isDark = useDarkReadingSurface(previewDark);
  const hidden =
    pathname.startsWith('/book/') && readerStatusBar.active && readerStatusBar.hidden;
  return (
    <StatusBar
      style={isDark ? 'light' : 'dark'}
      hidden={hidden}
      animated
      hideTransitionAnimation="fade"
    />
  );
}

function DesktopTitlebar(): React.JSX.Element | null {
  const pathname = usePathname();
  const { isWide } = useResponsiveLayout();
  const isDarkReading = useDarkReadingSurface();
  const inCall = useAppStore(
    (s) =>
      !!s.activeVoiceSessionId &&
      isRealtimeVoiceTransport(s.voiceTransport) &&
      !s.voiceQuietTextMode &&
      s.voiceScreenFocused
  );
  if (Platform.OS !== 'web' || !isTauriDesktop()) return null;

  const isMainTabRoute =
    pathname === '/' ||
    pathname === '/store' ||
    pathname === '/knowledge' ||
    pathname === '/care' ||
    pathname === '/speak' ||
    pathname.startsWith('/(tabs)');
  // 主 Tab 宽屏态已把窗口按钮融进顶部导航栏 WideTopHeader，无需重复叠层
  if (isMainTabRoute && isWide && !inCall) return null;
  // 阅读器和通话使用全屏布局。其它二级页面的内容从窗口按钮下方开始。
  return <DesktopFloatingTitlebar dark={isDarkReading} overlay={inCall || pathname.startsWith('/book/')} />;
}

function WebPhoneStatusBar({ previewDark }: { previewDark?: boolean }): React.JSX.Element {
  const pathname = usePathname();
  const readerStatusBar = useReaderStatusBarState();
  const [clock, setClock] = useState<string>(() => formatStatusClock());
  const isDarkStatusBar = useDarkReadingSurface(previewDark);
  const inkColor = isDarkStatusBar ? '#E9EFEA' : '#1B211E';
  const phoneSpec = getFramedWebMobileSpec();
  const hidden =
    pathname.startsWith('/book/') && readerStatusBar.active && readerStatusBar.hidden;

  useEffect(() => {
    const timer = setInterval(() => {
      setClock(formatStatusClock());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  return (
    <View
      testID="web-phone-status-bar"
      {...(Platform.OS === 'web'
        ? ({ dataSet: { statusBarHidden: hidden ? '1' : '0' } } as object)
        : null)}
      style={[
        styles.webStatusBar,
        hidden && styles.webStatusBarHidden,
        Platform.OS === 'web'
          ? ({
              transition:
                'opacity 220ms cubic-bezier(0.22, 1, 0.36, 1), transform 240ms cubic-bezier(0.22, 1, 0.36, 1)',
            } as object)
          : null,
      ]}
      pointerEvents="none"
    >
      <Text style={[styles.webStatusTime, { color: inkColor }]}>{clock}</Text>
      {phoneSpec.cutout === 'punch_hole' ? (
        <View style={styles.webPunchHoleCamera}>
          <View style={styles.webIslandLensGlint} />
        </View>
      ) : (
        <View style={styles.webDynamicIsland}>
          <View style={styles.webIslandLens}>
            <View style={styles.webIslandLensGlint} />
          </View>
        </View>
      )}
      <View style={styles.webStatusRight}>
        <Svg width={13} height={9} viewBox="0 0 16 12" fill="none">
          <Rect x="0" y="7" width="3" height="5" rx="0.8" fill={inkColor} />
          <Rect x="4.5" y="5" width="3" height="7" rx="0.8" fill={inkColor} />
          <Rect x="9" y="2.5" width="3" height="9.5" rx="0.8" fill={inkColor} />
          <Rect x="13.5" y="0" width="2.5" height="12" rx="0.8" fill={inkColor} opacity={0.35} />
        </Svg>
        <Svg width={18} height={9} viewBox="0 0 22 12" fill="none">
          <Rect
            x="0.8"
            y="0.8"
            width="17.5"
            height="10.4"
            rx="2.8"
            stroke={inkColor}
            strokeWidth={1.3}
          />
          <Rect x="2.6" y="2.6" width="12.4" height="6.8" rx="1.4" fill={inkColor} />
          <Rect x="19.5" y="3.8" width="1.8" height="4.4" rx="0.8" fill={inkColor} opacity={0.5} />
        </Svg>
      </View>
    </View>
  );
}

function GlobalToastHost(): React.JSX.Element {
  const toast = useAppStore((s) => s.toast);
  const dismissToast = useAppStore((s) => s.dismissToast);
  const { isWide, isCompact } = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const toastId = toast?.id ?? null;

  useEffect(() => {
    if (toastId === null) return;
    const timer = setTimeout(() => {
      dismissToast();
    }, 2600);
    return () => clearTimeout(timer);
  }, [toastId, dismissToast]);

  // 顶部安全区下方悬浮定位：与真机一致避开顶部标题栏与返回按钮，绝不遮挡顶部交互区与底栏
  const topOffset = isWide
    ? Math.ceil(insets.top) + 176
    : Math.ceil(insets.top) + (isCompact ? 92 : 86);

  return (
    <ToastBanner
      message={toast?.message ?? null}
      visible={Boolean(toast)}
      position="top"
      offset={topOffset}
    />
  );
}

function WebViewportFrame({
  framed,
  framedScale,
  phoneSpec,
  children,
}: {
  framed: boolean;
  framedScale: number;
  phoneSpec: ReturnType<typeof getFramedWebMobileSpec>;
  children: React.ReactNode;
}): React.JSX.Element {
  const parentFrame = useContext(SafeAreaFrameContext);
  const parentInsets = useContext(SafeAreaInsetsContext);
  const frameValue = useMemo(
    () => (framed ? { x: 0, y: 0, width: phoneSpec.width, height: phoneSpec.height } : parentFrame),
    [framed, phoneSpec.width, phoneSpec.height, parentFrame],
  );
  const insetsValue = framed ? phoneSpec.safeInsets : parentInsets;

  return (
    <SafeAreaFrameContext.Provider value={frameValue}>
      <SafeAreaInsetsContext.Provider value={insetsValue}>
        <View style={framed ? styles.webBackdrop : styles.root}>
          <View
            style={
              framed
                ? [
                    styles.webPhoneBezel,
                    {
                      width: phoneSpec.width + phoneSpec.bezelPad * 2,
                      height: phoneSpec.height + phoneSpec.bezelPad * 2,
                      padding: phoneSpec.bezelPad,
                      borderRadius: phoneSpec.cutout === 'punch_hole' ? 43 : 46,
                      transform: [{ scale: framedScale }],
                    },
                    Platform.OS === 'web'
                      ? ({
                          backgroundImage:
                            'linear-gradient(155deg, #3D3935 0%, #1F1D1B 48%, #2F2B28 100%)',
                          boxShadow:
                            '0 32px 76px rgba(20, 16, 12, 0.22), 0 8px 20px rgba(20, 16, 12, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.24)',
                        } as Record<string, unknown>)
                      : null,
                  ]
                : styles.root
            }
          >
            {children}
          </View>
          {framed ? (
            <View style={styles.webPhoneSpecBadge} pointerEvents="none">
              <Text style={styles.webPhoneSpecText}>
                {phoneSpec.label} · {phoneSpec.width}×{phoneSpec.height} dp（{phoneSpec.physicalLabel}）
                {framedScale < 0.995 ? ` · 等比缩放 ${Math.round(framedScale * 100)}%` : ' · 1:1'}
              </Text>
            </View>
          ) : null}
        </View>
      </SafeAreaInsetsContext.Provider>
    </SafeAreaFrameContext.Provider>
  );
}

export default function RootLayout(): React.JSX.Element {
  const { palette, theme, preset, icon, density } = useAppTheme();
  useEffect(() => syncWebUiThemeDocument(theme, density, preset), [theme, density, preset]);
  useEffect(() => syncWebIcon(icon), [icon]);
  const [previewDark, setPreviewDark] = useState<boolean>();
  const [launching, setLaunching] = useState(true);
  const finishLaunch = useCallback(() => setLaunching(false), []);
  const initialized = useAppStore((s) => s.initialized);
  useEffect(() => {
    if (initialized) void syncAndroidLaunch(preset, theme, icon);
  }, [initialized, preset, theme, icon]);
  const refreshDateIfNeeded = useAppStore((s) => s.refreshDateIfNeeded);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const keyboardInset = useWebKeyboardInset();
  const useFramedWebMobile =
    Platform.OS === 'web' && windowWidth > MOBILE_WEB_FRAME_BREAKPOINT;
  const phoneSpec = getFramedWebMobileSpec();
  const framedScale = useFramedWebMobile
    ? resolveFramedWebMobileScale(windowWidth, windowHeight)
    : 1;

  useEffect(bootstrapIfNeeded, []);
  useEffect(() => {
    if (Platform.OS === 'web') return attachWebControlKeys();
  }, []);

  // 应用初始化完成后静默检查一次 GitHub 新版本（Vitest 测试环境跳过真实网络请求）
  useEffect(() => {
    if (!initialized) return;
    if (typeof process !== 'undefined' && process.env && process.env.VITEST) {
      return;
    }
    const timer = setTimeout(() => {
      void useAppStore.getState().checkForAppUpdate({ manual: false });
    }, 1200);
    return () => clearTimeout(timer);
  }, [initialized]);

  // 监听前后台切换与窗口焦点变化，跨午夜时自动刷新今日打卡、学习队列与连续记录
  useEffect(() => {
    if (Platform.OS === 'web') {
      const g = globalThis as {
        document?: BrowserDocumentLike;
        window?: BrowserWindowLike;
      };
      const handleVisibilityChange = () => {
        if (
          !g.document?.visibilityState ||
          g.document.visibilityState === 'visible'
        ) {
          void refreshDateIfNeeded();
          if (initialized && !(typeof process !== 'undefined' && process.env?.VITEST)) {
            void useAppStore.getState().checkForAppUpdate({ manual: false });
          }
        }
      };
      const handleFocus = () => {
        void refreshDateIfNeeded();
        if (initialized && !(typeof process !== 'undefined' && process.env?.VITEST)) {
          void useAppStore.getState().checkForAppUpdate({ manual: false });
        }
      };

      g.document?.addEventListener('visibilitychange', handleVisibilityChange);
      g.window?.addEventListener('focus', handleFocus);

      return () => {
        g.document?.removeEventListener(
          'visibilitychange',
          handleVisibilityChange
        );
        g.window?.removeEventListener('focus', handleFocus);
      };
    }

    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refreshDateIfNeeded();
        if (initialized && !(typeof process !== 'undefined' && process.env?.VITEST)) {
          void useAppStore.getState().checkForAppUpdate({ manual: false });
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, [initialized, refreshDateIfNeeded]);

  // 自动对齐下一个本地午夜（00:00:01 缓冲），即使用户始终停留在前台也能跨日刷新今日打卡与连续记录
  useEffect(() => {
    let midnightTimer: ReturnType<typeof setTimeout> | null = null;
    let disposed = false;

    const scheduleNextMidnightRefresh = () => {
      const delayMs = getMsUntilNextLocalMidnight(new Date());
      midnightTimer = setTimeout(() => {
        if (disposed) return;
        void refreshDateIfNeeded();
        scheduleNextMidnightRefresh();
      }, delayMs);
    };

    scheduleNextMidnightRefresh();

    return () => {
      disposed = true;
      if (midnightTimer !== null) {
        clearTimeout(midnightTimer);
        midnightTimer = null;
      }
    };
  }, [refreshDateIfNeeded]);

  const appContent = (
    <View
      style={[
        styles.root,
        { backgroundColor: palette.canvas },
        !useFramedWebMobile && keyboardInset > 0 && { paddingBottom: keyboardInset },
        useFramedWebMobile && [
          styles.webPhoneScreen,
          { borderRadius: phoneSpec.cutout === 'punch_hole' ? 36 : 38 },
        ],
      ]}
    >
      <RootOverlayPortalProvider>
        <AppStatusBar previewDark={previewDark} />
        <DesktopTitlebar />
        <AppearanceStatusPreview.Provider value={setPreviewDark}>
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: palette.canvas },
            }}
          >
            <Stack.Screen name="index" />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="thought" />
            <Stack.Screen name="knowledge/[id]" />
            <Stack.Screen name="quiz/index" />
            <Stack.Screen name="scenario/[id]" />
            <Stack.Screen name="coach/session" />
            <Stack.Screen name="care/[id]" />
            <Stack.Screen name="settings" />
            <Stack.Screen name="appearance" />
            <Stack.Screen name="downloads" />
            <Stack.Screen name="video" />
            <Stack.Screen name="comic-discovery" />
            <Stack.Screen name="speech-settings" />
          </Stack>
        </AppearanceStatusPreview.Provider>
        {useFramedWebMobile ? <WebPhoneStatusBar previewDark={previewDark} /> : null}
      </RootOverlayPortalProvider>
      <GlobalToastHost />
      <AppUpdateModal />
      {launching ? <AppLaunch initialPage={initialPage} directWebTab={directWebTab} onFinish={finishLaunch} /> : null}
    </View>
  );

  return (
    <SafeAreaProvider>
      {Platform.OS === 'web' ? (
        <WebViewportFrame
          framed={useFramedWebMobile}
          framedScale={framedScale}
          phoneSpec={phoneSpec}
        >
          {appContent}
        </WebViewportFrame>
      ) : (
        <KeyboardAvoidingView behavior="padding" style={styles.root}>
          {appContent}
        </KeyboardAvoidingView>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#FAF8F4',
  },
  webBackdrop: {
    flex: 1,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  webPhoneBezel: {
    width: MOBILE_WEB_FRAME_WIDTH + 16,
    height: MOBILE_WEB_FRAME_MAX_HEIGHT + 16,
    borderRadius: 46,
    padding: 8,
    backgroundColor: '#1F1D1B',
  },
  webPhoneSpecBadge: {
    position: 'absolute',
    bottom: 6,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(22, 36, 30, 0.08)',
  },
  webPhoneSpecText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#526059',
    fontVariant: ['tabular-nums'],
  },
  webPhoneScreen: {
    flex: 1,
    width: '100%',
    height: '100%',
    borderRadius: 38,
    overflow: 'hidden',
    backgroundColor: '#FAF8F4',
  },
  webStatusBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 4,
    backgroundColor: 'transparent',
    opacity: 1,
    transform: [{ translateY: 0 }],
  },
  webStatusBarHidden: {
    opacity: 0,
    transform: [{ translateY: -12 }],
  },
  webStatusTime: {
    fontSize: 12,
    fontWeight: '600',
    color: '#1B211E',
    fontVariant: ['tabular-nums'],
  },
  webDynamicIsland: {
    width: 78,
    height: 20,
    borderRadius: 999,
    backgroundColor: '#161614',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingRight: 8,
  },
  webPunchHoleCamera: {
    width: 13,
    height: 13,
    borderRadius: 6.5,
    backgroundColor: '#161614',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  webIslandLens: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#1F3A30',
    alignItems: 'center',
    justifyContent: 'center',
  },
  webIslandLensGlint: {
    width: 2.5,
    height: 2.5,
    borderRadius: 1.25,
    backgroundColor: '#4CC38A',
    opacity: 0.72,
  },
  webStatusRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    opacity: 0.82,
  },
});
