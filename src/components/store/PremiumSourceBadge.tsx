import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { SparkIcon } from '../Icons';

export function PremiumSourceBadge({ sparkle }: { sparkle?: Animated.Value }) {
  return (
    <View style={styles.badge}>
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={sparkle ? { transform: [{ scale: sparkle }] } : undefined}
      >
        <SparkIcon size={13} color="#916018" strokeWidth={1.9} />
      </Animated.View>
      <Text style={styles.label}>优质</Text>
    </View>
  );
}

export function usePremiumSourcePulse(
  firstPremiumId: string | undefined,
  visible: boolean,
  reduceMotion: boolean,
  categoryScope: string,
) {
  const [sparkle] = useState(() => new Animated.Value(1));
  const animated = useRef<{ id: string; categoryScope: string } | null>(null);

  useEffect(() => {
    animated.current = null;
  }, [visible, categoryScope]);

  useEffect(() => {
    if (!visible || !firstPremiumId || reduceMotion || animated.current) return;
    animated.current = { id: firstPremiumId, categoryScope };
    const useNativeDriver = Platform.OS !== 'web';
    const pulse = Animated.sequence([
      Animated.delay(420),
      Animated.timing(sparkle, { toValue: 1.28, duration: 230, useNativeDriver, isInteraction: false }),
      Animated.timing(sparkle, { toValue: 1, duration: 390, useNativeDriver, isInteraction: false }),
    ]);
    pulse.start();
    return () => {
      pulse.stop();
      sparkle.setValue(1);
    };
  }, [visible, firstPremiumId, reduceMotion, categoryScope, sparkle]);

  const sparkleId = visible && !reduceMotion
    ? animated.current?.categoryScope === categoryScope ? animated.current.id : firstPremiumId
    : undefined;
  return { sparkle, sparkleId };
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
    backgroundColor: '#FFF2D7',
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  label: { fontSize: 10, fontWeight: '800', color: '#79501B' },
});
