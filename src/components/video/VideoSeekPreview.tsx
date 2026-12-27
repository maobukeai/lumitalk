import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
} from 'react';
import { Animated, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { useReduceMotion } from '../ScreenShell';
import { seekReadout, type SeekInput, type SeekPreview } from './seekPreview';

const native = Platform.OS !== 'web';

export interface SeekPreviewHandle {
  show: (preview: SeekPreview, source: SeekInput, holdMs?: number) => void;
  finish: () => void;
  dismiss: () => void;
}

/** Only the beginning and end of a gesture need to re-render the player. */
export function useSeekPreview() {
  const ref = useRef<SeekPreviewHandle>(null);
  const [source, setSource] = useState<SeekInput | null>(null);
  const [visibility] = useState(() => new Animated.Value(0));
  const controlsOpacity = useMemo(() => visibility.interpolate({
    inputRange: [0, 0.4, 1], outputRange: [1, 0, 0], extrapolate: 'clamp',
  }), [visibility]);
  return { ref, source, controlsOpacity, props: { ref, visibility, onSourceChange: setSource } };
}

interface Props {
  width: number;
  top?: number;
  left?: number;
  right?: number;
  drama?: boolean;
  visibility: Animated.Value;
  onSourceChange: (source: SeekInput | null) => void;
}

/** The playhead never lags behind the finger. Only its small highlight has inertia. */
function SeekTrail({ progress, accent }: { progress: number; accent: string }) {
  const [width, setWidth] = useState(0);
  const [head] = useState(() => new Animated.Value(0));
  const [trail] = useState(() => new Animated.Value(0));
  const previousWidth = useRef(0);

  useLayoutEffect(() => {
    const x = width * progress;
    if (width !== previousWidth.current) {
      previousWidth.current = width;
      trail.setValue(x);
    }
    head.setValue(x);
  }, [width, progress, head, trail]);

  useEffect(() => {
    const follow = Animated.spring(trail, {
      toValue: head, stiffness: 290, damping: 28, mass: 0.65, overshootClamping: true,
      useNativeDriver: native, isInteraction: false,
    });
    follow.start();
    return () => follow.stop();
  }, [head, trail]);

  const tailStyle = useMemo(() => {
    const length = Animated.subtract(head, trail).interpolate({
      inputRange: [-24, 24], outputRange: [-24, 24], extrapolate: 'clamp',
    });
    // Negative scale mirrors the gradient when the finger reverses direction.
    return {
      transform: [
        { translateX: Animated.subtract(head, Animated.multiply(length, 0.5)) },
        { scaleX: Animated.multiply(length, 1 / 24) },
      ],
    };
  }, [head, trail]);

  return (
    <View
      style={styles.trailClip}
      onLayout={event => setWidth(event.nativeEvent.layout.width)}
    >
      <Animated.View style={[styles.tail, tailStyle]}>
        <LinearGradient
          start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }}
          colors={[`${accent}00`, accent, '#FFFFFF']}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

/** A single, non-interactive row along the safe top edge. No panel over the picture. */
export const VideoSeekPreview = forwardRef<SeekPreviewHandle, Props>(function VideoSeekPreview(
  { width, top = 0, left = 0, right = 0, drama = false, visibility, onSourceChange }, ref,
) {
  const reduceMotion = useReduceMotion();
  const [value, setValue] = useState<SeekPreview | null>(null);
  const [released, setReleased] = useState(false);
  const [flow] = useState(() => new Animated.Value(0));
  const latest = useRef<SeekPreview | null>(null);
  const sourceRef = useRef<SeekInput | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exiting = useRef(false);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  const dismiss = useCallback(() => {
    clearTimer();
    if (!sourceRef.current) return;
    visibility.stopAnimation();
    visibility.setValue(0);
    latest.current = null;
    sourceRef.current = null;
    exiting.current = false;
    setValue(null);
    onSourceChange(null);
  }, [clearTimer, visibility, onSourceChange]);

  const finish = useCallback(() => {
    if (!latest.current || exiting.current) return;
    clearTimer();
    exiting.current = true;
    setReleased(true);
    const delay = latest.current.cancelled ? 340 : sourceRef.current === 'shortcut' ? 0 : 100;
    timer.current = setTimeout(() => {
      timer.current = null;
      if (reduceMotion) return dismiss();
      Animated.timing(visibility, {
        toValue: 0, duration: 180, easing: Easing.inOut(Easing.quad),
        useNativeDriver: native, isInteraction: false,
      }).start(({ finished }) => {
        if (finished && exiting.current) dismiss();
      });
    }, delay);
  }, [clearTimer, dismiss, reduceMotion, visibility]);

  useImperativeHandle(ref, () => ({
    show(preview, source, holdMs = 0) {
      if (!Number.isFinite(preview.durationSec) || preview.durationSec <= 0) return;
      clearTimer();
      if (!sourceRef.current || exiting.current) {
        exiting.current = false;
        setReleased(false);
        visibility.stopAnimation();
        if (reduceMotion) visibility.setValue(1);
        else Animated.timing(visibility, {
          toValue: 1, duration: 165, easing: Easing.out(Easing.cubic),
          useNativeDriver: native, isInteraction: false,
        }).start();
      }
      if (sourceRef.current !== source) {
        sourceRef.current = source;
        onSourceChange(source);
      }
      latest.current = preview;
      setValue(preview);
      if (holdMs > 0) timer.current = setTimeout(finish, holdMs);
    },
    finish,
    dismiss,
  }), [clearTimer, dismiss, finish, onSourceChange, reduceMotion, visibility]);

  useEffect(() => () => {
    clearTimer();
    visibility.stopAnimation();
    if (sourceRef.current) {
      visibility.setValue(0);
      onSourceChange(null);
    }
  }, [clearTimer, onSourceChange, visibility]);

  const motion = useMemo(() => {
    const phase = (a: number, b: number) => flow.interpolate({
      inputRange: [0, 0.5, 1], outputRange: [a, b, a],
    });
    return {
      lift: visibility.interpolate({ inputRange: [0, 1], outputRange: [-5, 0] }),
      halo: phase(0.2, 0.35),
      pulse: phase(0.84, 1.12),
      arrowA: phase(1, 0.5),
      arrowB: phase(0.5, 1),
      drift: phase(-0.75, 0.75),
    };
  }, [flow, visibility]);
  const moving = Boolean(value && !value.cancelled && !released && !reduceMotion);
  useEffect(() => {
    if (!moving) {
      flow.setValue(0);
      return;
    }
    const animation = Animated.loop(Animated.timing(flow, {
      toValue: 1, duration: 880, easing: Easing.linear, useNativeDriver: native, isInteraction: false,
    }));
    animation.start();
    return () => animation.stop();
  }, [flow, moving]);

  if (!value) return null;
  const readout = seekReadout(value, released);
  const reverse = readout.direction < 0;
  const accent = value.cancelled ? '#FF968D' : drama ? '#FF9C77' : '#72F3C2';
  const fill = value.cancelled ? '#FF756B' : drama ? '#FF7148' : '#30D79B';
  const available = width - left - right;
  const small = available < 480;
  const tiny = available < 300;
  const side = tiny ? 10 : small ? 15 : 24;
  const anchor = top + (small ? 5 : 10);
  const point = `${readout.progress * 100}%` as const;
  const long = readout.duration.length > 5;
  const showDuration = available >= (long ? 320 : 224);
  const time = long && readout.time.length === 5 ? '0:' + readout.time : readout.time;
  return (
    <Animated.View
      pointerEvents="none"
      testID={drama ? 'drama-osd-seek' : 'video-osd-seek'}
      style={[styles.edge, { opacity: visibility }]}
    >
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(4,9,13,0.73)', 'rgba(4,9,13,0.53)', 'rgba(4,9,13,0)']}
        locations={[0, (anchor + 10) / (anchor + 37), 1]}
        style={[styles.shade, { height: anchor + 37 }]}
      />
      <Animated.View style={[
        styles.row,
        { marginTop: anchor, marginLeft: left + side, marginRight: right + side },
        !reduceMotion && { transform: [{ translateY: motion.lift }] },
      ]}>
        <View style={styles.clock}>
          <Text maxFontSizeMultiplier={1.12} numberOfLines={1} style={[styles.time, !small && styles.wideTime]}>
            {time}
          </Text>
          {showDuration && (
            <Text maxFontSizeMultiplier={1.1} numberOfLines={1} style={styles.duration}>
              {'/ '}{readout.duration}
            </Text>
          )}
        </View>
        <View style={[styles.track, tiny && styles.tinyTrack]}>
          <View style={styles.line} />
          <View style={[styles.line, { backgroundColor: fill, width: point }]} />
          {!reduceMotion && !value.cancelled && <SeekTrail progress={readout.progress} accent={accent} />}
          <View style={[styles.origin, { left: `${readout.origin * 100}%` }]} />
          <View testID="seek-preview-head" style={[styles.head, { left: point }]}>
            <Animated.View style={[
              styles.halo,
              {
                backgroundColor: accent,
                opacity: moving ? motion.halo : 0.2,
                transform: [{ scale: moving ? motion.pulse : 0.86 }],
              },
            ]} />
            <View style={[styles.dot, { borderColor: accent }]} />
          </View>
        </View>
        <View style={[styles.change, !tiny && { minWidth: long ? 74 : 60 }]}>
          {!value.cancelled && readout.direction !== 0 && available >= 232 && (
            <View style={[styles.arrows, reverse && styles.reverse]}>
              {[0, 1].map(index => (
                <Animated.View key={index} style={{
                  opacity: moving ? (index ? motion.arrowB : motion.arrowA) : 0.92,
                  transform: [{ translateX: moving ? motion.drift : 0 }],
                }}>
                  <Svg width={5} height={10} viewBox="0 0 5 10" fill="none">
                    <Path d="M1 1.75 4 5 1 8.25" stroke={accent} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
                  </Svg>
                </Animated.View>
              ))}
            </View>
          )}
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.1}
            style={[styles.delta, { color: accent }]}
          >
            {readout.label}
          </Text>
        </View>
      </Animated.View>
    </Animated.View>
  );
});

const digits = {
  fontVariant: ['tabular-nums'] as ['tabular-nums'],
  textShadowColor: 'rgba(0,0,0,0.8)',
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 3,
};
const styles = StyleSheet.create({
  edge: { position: 'absolute', left: 0, right: 0, top: 0, zIndex: 32 },
  shade: { position: 'absolute', top: 0, left: 0, right: 0 },
  row: { height: 23, flexDirection: 'row', alignItems: 'center' },
  clock: { flexDirection: 'row', alignItems: 'baseline' },
  time: { ...digits, color: '#FFFFFF', fontWeight: '800', fontSize: 14 },
  wideTime: { fontSize: 15 },
  duration: { ...digits, marginLeft: 4, color: 'rgba(255,255,255,0.85)', fontWeight: '500', fontSize: 11.5 },
  track: { flex: 1, height: 16, justifyContent: 'center', marginHorizontal: 13 },
  tinyTrack: { marginHorizontal: 9 },
  line: {
    position: 'absolute', left: 0, width: '100%', height: 2, borderRadius: 1,
    backgroundColor: 'rgba(255,255,255,0.38)',
  },
  trailClip: { position: 'absolute', left: 0, right: 0, height: 3, overflow: 'hidden' },
  tail: { width: 24, height: 3, marginLeft: -12 },
  origin: {
    position: 'absolute', height: 6, width: 1.5, borderRadius: 1,
    marginLeft: -0.75, backgroundColor: 'rgba(255,255,255,0.9)',
  },
  head: {
    position: 'absolute', width: 16, height: 16, marginLeft: -8,
    alignItems: 'center', justifyContent: 'center',
  },
  halo: { position: 'absolute', width: 15, height: 15, borderRadius: 8 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#FFF', borderWidth: 1.5 },
  change: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
  arrows: { flexDirection: 'row', alignItems: 'center', marginRight: 4 },
  reverse: { transform: [{ rotate: '180deg' }] },
  delta: { ...digits, fontSize: 12, fontWeight: '700' },
});
