import { Animated, Platform, StyleSheet, type ViewStyle } from 'react-native';
import { LAUNCH_MOTION_MS } from './launchTiming';
import { smoothLaunchTrack, type LaunchTrack } from './launchCurve';

// 统一使用 0..1 的时间点。Web 交给 CSS 合成层，避免页面模块求值时卡住眨眼和翻页。
function browserMotion(times: number[], track: LaunchTrack, reduceMotion: boolean) {
  const { opacity, y, scale, scaleX, scaleY, rotate } = track;
  const frame = (i: number) => {
    const transform = [
      y && `translateY(${y[i]}px)`,
      scale && `scale(${scale[i]})`,
      scaleX && `scaleX(${scaleX[i]})`,
      scaleY && `scaleY(${scaleY[i]})`,
      rotate && `rotate(${rotate[i]}deg)`,
    ].filter(Boolean).join(' ');
    return { ...(opacity && { opacity: opacity[i] }), ...(transform && { transform }) };
  };
  const keyframes: Record<string, ReturnType<typeof frame>> = { '0%': frame(0) };
  times.forEach((time, i) => { keyframes[`${Math.round(time * 10000) / 100}%`] = frame(i); });
  keyframes['100%'] = frame(times.length - 1);
  // react-native-web 在 StyleSheet.create 时将 animationKeyframes 编译为 @keyframes。
  return StyleSheet.create({
    motion: {
      animationKeyframes: keyframes,
      animationDuration: reduceMotion ? '0ms' : `${LAUNCH_MOTION_MS}ms`,
      animationTimingFunction: 'linear',
      animationFillMode: 'both',
    } as ViewStyle,
  }).motion;
}

export function createLaunchMotion(progress: Animated.Value, reduceMotion: boolean) {
  return (points: number[], values: LaunchTrack): Animated.WithAnimatedValue<ViewStyle> => {
    const { times, track } = smoothLaunchTrack(points, values);
    if (Platform.OS === 'web') return browserMotion(times, track, reduceMotion);
    const { opacity, y, scale, scaleX, scaleY, rotate } = track;
    const interpolate = (outputRange: number[]) =>
      progress.interpolate({ inputRange: times, outputRange, extrapolate: 'clamp' });
    return {
      ...(opacity && { opacity: interpolate(opacity) }),
      transform: [
        ...(y ? [{ translateY: interpolate(y) }] : []),
        ...(scale ? [{ scale: interpolate(scale) }] : []),
        ...(scaleX ? [{ scaleX: interpolate(scaleX) }] : []),
        ...(scaleY ? [{ scaleY: interpolate(scaleY) }] : []),
        ...(rotate ? [{
          rotate: progress.interpolate({
            inputRange: times, outputRange: rotate.map(angle => `${angle}deg`), extrapolate: 'clamp',
          }),
        }] : []),
      ],
    };
  };
}
