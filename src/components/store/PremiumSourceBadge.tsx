import { useEffect, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, Text } from 'react-native';
import { SparkIcon } from '../Icons';
import { useAppTheme } from '../useAppTheme';

export function PremiumSourceBadge({
  sparkle,
  label = '优质',
  variant = 'premium',
}: {
  sparkle?: Animated.Value;
  label?: string;
  variant?: 'premium' | 'official';
}) {
  const { isDark } = useAppTheme();
  const isOfficial = variant === 'official';
  const [pulse] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!isOfficial) return;
    const useNativeDriver = Platform.OS !== 'web';
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver, isInteraction: false }),
        Animated.timing(pulse, { toValue: 0, duration: 900, useNativeDriver, isInteraction: false }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      pulse.setValue(0);
    };
  }, [isOfficial, pulse]);

  const iconScale = sparkle ?? (isOfficial ? pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.24] }) : undefined);
  const badgeOpacity = isOfficial ? pulse.interpolate({ inputRange: [0, 1], outputRange: [0.88, 1] }) : 1;

  const badgeToneStyle = isDark
    ? isOfficial
      ? {
          backgroundColor: 'rgba(255, 196, 92, 0.18)',
          borderColor: 'rgba(255, 206, 118, 0.42)',
        }
      : {
          backgroundColor: 'rgba(255, 196, 92, 0.14)',
          borderColor: 'rgba(255, 196, 92, 0.28)',
        }
    : isOfficial
      ? styles.officialBadge
      : undefined;

  const iconColor = isDark
    ? isOfficial
      ? '#FFD98E'
      : '#F5C46B'
    : isOfficial
      ? '#B45309'
      : '#916018';

  const labelToneStyle = isDark
    ? { color: isOfficial ? '#FFE2A6' : '#F6CA78' }
    : isOfficial
      ? styles.officialLabel
      : undefined;

  return (
    <Animated.View
      style={[
        styles.badge,
        badgeToneStyle,
        isOfficial ? { opacity: badgeOpacity } : undefined,
      ]}
    >
      <Animated.View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={iconScale ? { transform: [{ scale: iconScale }] } : undefined}
      >
        <SparkIcon size={13} color={iconColor} strokeWidth={isOfficial ? 2.2 : 1.9} />
      </Animated.View>
      <Text style={[styles.label, labelToneStyle]}>{label}</Text>
    </Animated.View>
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
    gap: 4,
    flexShrink: 0,
    backgroundColor: '#FFF2D7',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(180, 118, 28, 0.24)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  label: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: '#79501B' },
  officialBadge: {
    backgroundColor: '#FEF3C7',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#D97706',
    paddingHorizontal: 8,
  },
  officialLabel: { color: '#92400E', letterSpacing: 0.2 },
});
