import { useEffect, useRef } from 'react';
import { Animated, Easing, Platform, Pressable, StyleSheet, Switch, View, type SwitchProps } from 'react-native';
import { useAppTheme } from './useAppTheme';
import { useReduceMotion } from './ScreenShell';

/** Preserve native switch gestures and give the web control a full touch target. */
export function SwitchControl(props: Pick<SwitchProps, 'disabled' | 'testID' | 'trackColor' | 'thumbColor'> & {
  accessibilityLabel: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
}) {
  const { palette } = useAppTheme();
  if (Platform.OS !== 'web') return <Switch {...props} hitSlop={10} />;
  const active = props.trackColor?.true;
  return (
    <Pressable
      accessibilityRole="switch"
      aria-checked={props.value}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      disabled={props.disabled}
      onPress={() => props.onValueChange(!props.value)}
      style={({ pressed }) => [styles.target, { opacity: props.disabled ? 0.48 : pressed ? 0.76 : 1 }]}
    >
      <SwitchIndicator value={props.value} activeColor={typeof active === 'string' ? active : palette.pine} />
    </Pressable>
  );
}

/** Visual thumb only. The surrounding control owns the switch action and label. */
export function SwitchIndicator({ value, activeColor }: { value: boolean; activeColor: string }) {
  const { isDark } = useAppTheme();
  const reduced = useReduceMotion();
  const offset = useRef(new Animated.Value(value ? 20 : 0)).current;
  useEffect(() => {
    const target = value ? 20 : 0;
    if (reduced) {
      offset.setValue(target);
      return;
    }
    const slide = Animated.timing(offset, {
      toValue: target,
      duration: 170,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: Platform.OS !== 'web',
    });
    slide.start();
    return () => slide.stop();
  }, [offset, reduced, value]);

  return (
    <View
      pointerEvents="none"
      style={[styles.track, { backgroundColor: value ? activeColor : isDark ? '#535E6B' : '#808B85' }]}
    >
      <Animated.View style={[styles.thumb, { transform: [{ translateX: offset }] }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  target: { width: 48, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  track: { width: 44, height: 24, padding: 3, borderRadius: 12, flexShrink: 0 },
  thumb: { width: 18, height: 18, borderRadius: 9, backgroundColor: '#FFFFFF' },
});
