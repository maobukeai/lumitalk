import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Platform, Pressable, StyleSheet } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { useSegments } from 'expo-router';
import { useAppStore } from '../../state/useAppStore';
import { useReduceMotion } from '../ScreenShell';
import { useAppTheme } from '../useAppTheme';
import { LaunchArtwork } from './LaunchArtwork';
import { LAUNCH_FADE_MS, LAUNCH_MOTION_MS, launchWaitMs } from './launchTiming';

const native = Platform.OS !== 'web';
let nativeGuard: ReturnType<typeof setTimeout> | undefined;

// 在路由首次提交前接管系统启动图。只等第一帧布局，不等数据库或网络。
if (native) {
  void SplashScreen.preventAutoHideAsync().catch(() => {});
  // 第一帧与系统图同尺寸，直接交接，避免两层图标在淡出时重叠。
  SplashScreen.setOptions({ duration: 0, fade: false });
  nativeGuard = setTimeout(releaseStartupImage, 6000);
}

function releaseStartupImage() {
  if (!native) {
    if (typeof document !== 'undefined') document.getElementById('qingyu-boot')?.remove();
  } else if (nativeGuard !== undefined) {
    clearTimeout(nativeGuard);
    nativeGuard = undefined;
    SplashScreen.hide();
  }
}

interface AppLaunchProps {
  initialPage?: Promise<unknown>;
  directWebTab?: boolean;
  onFinish: () => void;
}

export function AppLaunch({ initialPage, directWebTab = false, onFinish }: AppLaunchProps) {
  const { palette, icon } = useAppTheme();
  const initialized = useAppStore(s => s.initialized);
  const failed = useAppStore(s => !s.initialized && !!s.error);
  const reduceMotion = useReduceMotion() || directWebTab;
  const routeReady = useSegments().length > 0;
  const [laidOut, setLaidOut] = useState(false);
  const [started, setStarted] = useState(!native);
  const [pageReady, setPageReady] = useState(!initialPage);
  const [closing, setClosing] = useState(false);
  const startTime = useRef(0);
  const progress = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const opacity = useRef(new Animated.Value(1)).current;
  const dismiss = useCallback(() => setClosing(true), []);
  const onFirstLayout = useCallback(() => {
    releaseStartupImage();
    setLaidOut(true);
  }, []);

  useLayoutEffect(() => {
    // 直达标签页沿用 HTML 启动图，初始化和目标模块就绪后直接交给页面。
    // 不再叠加可点击的开屏层，否则用户点首卡时可能只跳过了开屏。
    if (!native && !directWebTab) releaseStartupImage();
    return releaseStartupImage;
  }, [directWebTab]);

  useEffect(() => {
    if (started) return;
    const fallback = setTimeout(() => {
      releaseStartupImage();
      setStarted(true);
    }, 500);
    return () => clearTimeout(fallback);
  }, [started]);

  // index 仅做重定向。先留一帧提交实际页面的原生视图，再启动动画。
  useEffect(() => {
    if (started || !laidOut || !routeReady) return;
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setStarted(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [laidOut, routeReady, started]);

  useEffect(() => {
    if (!initialPage) return;
    let active = true;
    void initialPage.then(() => {
      if (active) setPageReady(true);
    });
    return () => { active = false; };
  }, [initialPage]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') onFinish();
    });
    return () => subscription.remove();
  }, [onFinish]);

  useLayoutEffect(() => {
    if (!started) return;
    if (!startTime.current) startTime.current = Date.now();
    if (!native) return;
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }
    const motion = Animated.timing(progress, {
      toValue: 1,
      duration: LAUNCH_MOTION_MS,
      easing: Easing.linear,
      useNativeDriver: native,
      isInteraction: false,
    });
    motion.start();
    return () => motion.stop();
  }, [progress, reduceMotion, started]);

  useEffect(() => {
    if (closing || !started) return;
    const wait = launchWaitMs(Date.now() - startTime.current, initialized && pageReady, failed, reduceMotion);
    if (!wait) return dismiss();
    const timer = setTimeout(dismiss, wait);
    return () => clearTimeout(timer);
  }, [closing, dismiss, failed, initialized, pageReady, reduceMotion, started]);

  useEffect(() => {
    if (!closing) return;
    if (reduceMotion || failed) return onFinish();
    const fade = Animated.timing(opacity, {
      toValue: 0,
      duration: LAUNCH_FADE_MS,
      easing: Easing.inOut(Easing.quad),
      useNativeDriver: native,
      isInteraction: false,
    });
    fade.start(({ finished }) => { if (finished) onFinish(); });
    return () => fade.stop();
  }, [closing, failed, onFinish, opacity, reduceMotion]);

  if (directWebTab) return null;
  return (
    <Animated.View
      testID="app-launch"
      style={[styles.screen, {
        opacity, backgroundColor: palette.isDark ? palette.canvas
          : palette.preset === 'iris' ? '#F7F5FF' : palette.canvas,
      }]}
      onLayout={native ? onFirstLayout : undefined}
      accessibilityViewIsModal
      onAccessibilityEscape={dismiss}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={dismiss}
        accessibilityRole="button"
        accessibilityLabel="晴语，跳过开屏动画"
      >
        <LaunchArtwork progress={progress} reduceMotion={reduceMotion} palette={palette} icon={icon} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  screen: { ...StyleSheet.absoluteFill, zIndex: 20, overflow: 'hidden' },
});
