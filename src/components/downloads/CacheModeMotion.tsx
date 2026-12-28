import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { resolveTouchHitSlop } from '../../theme/tokens';
import { CheckIcon, DownloadIcon, RefreshIcon } from '../Icons';
import { useReduceMotion } from '../ScreenShell';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

export interface CacheMotionPalette {
  readonly ink: string;
  readonly ink2: string;
  readonly muted: string;
  readonly cardBg: string;
  readonly subtleBg: string;
  readonly border: string;
  readonly accent: string;
  readonly accentBright: string;
  readonly accentSoft: string;
  readonly accentBorder: string;
  readonly amber: string;
  readonly amberSoft: string;
  readonly amberBorder: string;
  readonly isDark: boolean;
}

/** 卡片右上角「缓存」入口胶囊（含下载中呼吸脉冲点 + 弹性按压回弹） */
export function CacheTogglePill({
  savedCount,
  activeCount,
  errorCount,
  palette,
  testID,
  accessibilityLabel,
  onPress,
}: {
  savedCount: number;
  activeCount: number;
  errorCount: number;
  palette: CacheMotionPalette;
  testID?: string;
  accessibilityLabel?: string;
  onPress: () => void;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const pressScale = useRef(new Animated.Value(1)).current;
  const pulseAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion || activeCount <= 0) {
      pulseAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 850,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 850,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [activeCount, reduceMotion, pulseAnim]);

  const handlePress = () => {
    if (!reduceMotion) {
      pressScale.setValue(0.9);
      Animated.spring(pressScale, {
        toValue: 1,
        tension: 300,
        friction: 14,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    }
    onPress();
  };

  const hasErrorOnly = errorCount > 0 && activeCount === 0;
  const badgeNum = activeCount > 0 ? activeCount : savedCount;
  const pulseScale = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.35] });
  const pulseOpacity = pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.95, 0.35] });

  return (
    <Animated.View style={{ transform: [{ scale: pressScale }], flexShrink: 0 }}>
      <Pressable
        testID={testID}
        hitSlop={resolveTouchHitSlop(28)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? '进入离线缓存模式'}
        onPress={handlePress}
        style={({ pressed }) => [
          styles.cachePill,
          {
            backgroundColor: hasErrorOnly ? palette.amberSoft : palette.accentSoft,
            borderColor: hasErrorOnly ? palette.amberBorder : palette.accentBorder,
          },
          pressed && styles.pressed,
        ]}
      >
        <DownloadIcon
          size={11.5}
          color={hasErrorOnly ? palette.amber : palette.accentBright}
        />
        <Text
          numberOfLines={1}
          style={[
            styles.cachePillText,
            { color: hasErrorOnly ? palette.amber : palette.accentBright },
          ]}
        >
          {activeCount > 0 ? '缓存中' : '缓存'}
        </Text>
        {activeCount > 0 ? (
          <Animated.View
            style={[
              styles.livePulseDot,
              {
                backgroundColor: palette.accentBright,
                opacity: pulseOpacity,
                transform: [{ scale: pulseScale }],
              },
            ]}
          />
        ) : null}
        {badgeNum > 0 ? (
          <View
            style={[
              styles.countBadge,
              { backgroundColor: hasErrorOnly ? palette.amber : palette.accent },
            ]}
          >
            <Text style={styles.countBadgeText}>{badgeNum}</Text>
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

/** 缓存模式底部弹簧滑入确认栏（支持快捷下当前集/话 + 计数脉冲主按钮） */
export function CacheActionDock({
  unit,
  selectedCount,
  quickActionLabel,
  quickActionDisabled,
  busy = false,
  palette,
  onQuickCurrent,
  onConfirmSelected,
}: {
  unit: '集' | '话';
  selectedCount: number;
  quickActionLabel: string;
  quickActionDisabled: boolean;
  busy?: boolean;
  palette: CacheMotionPalette;
  onQuickCurrent: () => void;
  onConfirmSelected: () => void;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const enterAnim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const ctaPopAnim = useRef(new Animated.Value(1)).current;
  const prevCountRef = useRef(selectedCount);

  useEffect(() => {
    if (reduceMotion) {
      enterAnim.setValue(1);
      return;
    }
    enterAnim.setValue(0);
    const anim = Animated.spring(enterAnim, {
      toValue: 1,
      tension: 250,
      friction: 21,
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    anim.start();
    return () => anim.stop();
  }, [enterAnim, reduceMotion]);

  useEffect(() => {
    if (prevCountRef.current === selectedCount) return;
    prevCountRef.current = selectedCount;
    if (reduceMotion || selectedCount <= 0) return;
    ctaPopAnim.setValue(0.95);
    const anim = Animated.spring(ctaPopAnim, {
      toValue: 1,
      tension: 320,
      friction: 14,
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    anim.start();
    return () => anim.stop();
  }, [selectedCount, ctaPopAnim, reduceMotion]);

  const translateY = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  const scale = enterAnim.interpolate({ inputRange: [0, 1], outputRange: [0.97, 1] });
  const canSubmit = selectedCount > 0 && !busy;
  const solidInk = palette.isDark ? '#081812' : '#FFFFFF';

  return (
    <Animated.View
      testID="episode-cache-action-dock"
      style={[
        styles.dockRow,
        {
          borderTopColor: palette.border,
          opacity: enterAnim,
          transform: [{ translateY }, { scale }],
        },
      ]}
    >
      <Pressable
        testID="episode-cache-quick-current"
        disabled={quickActionDisabled || busy}
        accessibilityRole="button"
        accessibilityLabel={quickActionLabel}
        onPress={onQuickCurrent}
        style={({ pressed }) => [
          styles.quickBtn,
          {
            backgroundColor: palette.subtleBg,
            borderColor: palette.border,
            opacity: quickActionDisabled || busy ? 0.5 : pressed ? 0.72 : 1,
          },
        ]}
      >
        <DownloadIcon size={12.5} color={palette.ink} />
        <Text numberOfLines={1} style={[styles.quickBtnText, { color: palette.ink }]}>
          {quickActionLabel}
        </Text>
      </Pressable>

      <Animated.View style={[styles.confirmWrap, { transform: [{ scale: ctaPopAnim }] }]}>
        <Pressable
          testID="episode-cache-confirm"
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel={
            selectedCount > 0
              ? `立即缓存所选 ${selectedCount} ${unit}`
              : `请选择要缓存的${unit === '话' ? '章节' : '剧集'}`
          }
          onPress={onConfirmSelected}
          style={({ pressed }) => [
            styles.confirmBtn,
            {
              backgroundColor: palette.accent,
              opacity: !canSubmit ? 0.44 : pressed ? 0.8 : 1,
            },
            Platform.OS === 'web' && canSubmit
              ? ({
                  backgroundImage: palette.isDark
                    ? 'linear-gradient(135deg, #35D394 0%, #1E9E6E 100%)'
                    : 'linear-gradient(135deg, #1E7D5B 0%, #145B42 100%)',
                  boxShadow: palette.isDark
                    ? '0 6px 16px rgba(53, 211, 148, 0.28)'
                    : '0 6px 16px rgba(24, 121, 86, 0.24)',
                } as unknown as ViewStyle)
              : null,
          ]}
        >
          <Text numberOfLines={1} style={[styles.confirmBtnText, { color: solidInk }]}>
            {selectedCount > 0
              ? `立即缓存所选 ${selectedCount} ${unit}`
              : `点选上方${unit === '话' ? '章节' : '剧集'}加入缓存`}
          </Text>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

/** 轻量单行状态/报错提示条（替代占满半屏的旧报错大卡） */
export function CacheStatusStrip({
  tone,
  message,
  retryLabel,
  palette,
  onRetry,
  onDismiss,
}: {
  tone: 'error' | 'info' | 'offline';
  message: string;
  retryLabel?: string;
  palette: CacheMotionPalette;
  onRetry?: () => void;
  onDismiss?: () => void;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const anim = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reduceMotion) {
      anim.setValue(1);
      return;
    }
    anim.setValue(0);
    const a = Animated.spring(anim, {
      toValue: 1,
      tension: 250,
      friction: 22,
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    a.start();
    return () => a.stop();
  }, [message, anim, reduceMotion]);

  const handleRetry = () => {
    if (!reduceMotion) {
      spinAnim.setValue(0);
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    }
    onRetry?.();
  };

  const spinRotate = spinAnim.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const translateY = anim.interpolate({ inputRange: [0, 1], outputRange: [-6, 0] });

  const isError = tone === 'error';
  const bg = isError ? palette.amberSoft : palette.accentSoft;
  const border = isError ? palette.amberBorder : palette.accentBorder;
  const fg = isError ? palette.amber : palette.accentBright;

  return (
    <Animated.View
      testID={isError ? 'episode-cache-error-strip' : 'episode-cache-notice-strip'}
      accessibilityLiveRegion="polite"
      style={[
        styles.strip,
        {
          backgroundColor: bg,
          borderColor: border,
          opacity: anim,
          transform: [{ translateY }],
        },
      ]}
    >
      <View style={styles.stripLead}>
        {isError ? (
          <Svg width={13} height={13} viewBox="0 0 24 24" fill="none">
            <Circle cx={12} cy={12} r={9} stroke={fg} strokeWidth={2} />
            <Path d="M12 8v5M12 16h.01" stroke={fg} strokeWidth={2.2} strokeLinecap="round" />
          </Svg>
        ) : (
          <CheckIcon size={12} color={fg} strokeWidth={2.6} />
        )}
        <Text numberOfLines={2} style={[styles.stripText, { color: fg }]}>
          {message}
        </Text>
      </View>

      {onRetry ? (
        <Pressable
          hitSlop={resolveTouchHitSlop(28)}
          accessibilityRole="button"
          accessibilityLabel={retryLabel ?? '重试下载'}
          onPress={handleRetry}
          style={({ pressed }) => [
            styles.stripActionBtn,
            { backgroundColor: palette.cardBg, borderColor: border },
            pressed && styles.pressed,
          ]}
        >
          <Animated.View style={{ transform: [{ rotate: spinRotate }] }}>
            <RefreshIcon size={11} color={fg} />
          </Animated.View>
          <Text style={[styles.stripActionText, { color: fg }]}>{retryLabel ?? '重试'}</Text>
        </Pressable>
      ) : onDismiss ? (
        <Pressable
          hitSlop={resolveTouchHitSlop(28)}
          accessibilityRole="button"
          accessibilityLabel="关闭提示"
          onPress={onDismiss}
          style={({ pressed }) => [styles.stripCloseBtn, pressed && styles.pressed]}
        >
          <Text style={[styles.stripCloseText, { color: fg }]}>×</Text>
        </Pressable>
      ) : null}
    </Animated.View>
  );
}

/** 勾选态微果冻弹跳容器（仅在选中状态变化时触发弹性微弹，保持轻量流畅） */
export function CachePickBounce({
  picked,
  style,
  children,
}: {
  picked: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}): React.JSX.Element {
  const reduceMotion = useReduceMotion();
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const prevPickedRef = useRef(picked);

  useEffect(() => {
    if (prevPickedRef.current === picked) return;
    prevPickedRef.current = picked;
    if (reduceMotion) return;
    scaleAnim.setValue(picked ? 0.91 : 0.96);
    const anim = Animated.spring(scaleAnim, {
      toValue: 1,
      tension: picked ? 320 : 260,
      friction: picked ? 12 : 16,
      useNativeDriver: USE_NATIVE_DRIVER,
    });
    anim.start();
    return () => anim.stop();
  }, [picked, scaleAnim, reduceMotion]);

  return (
    <Animated.View style={[style, { transform: [{ scale: scaleAnim }] }]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  cachePill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 9,
    borderRadius: 999,
    borderWidth: 1,
  },
  cachePillText: { fontSize: 11.5, fontWeight: '700' },
  livePulseDot: { width: 5.5, height: 5.5, borderRadius: 3 },
  countBadge: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  dockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    zIndex: 1,
  },
  quickBtn: {
    height: 38,
    paddingHorizontal: 11,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    flexShrink: 0,
  },
  quickBtnText: { fontSize: 12, fontWeight: '700' },
  confirmWrap: { flex: 1, minWidth: 0 },
  confirmBtn: {
    height: 38,
    paddingHorizontal: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtnText: { fontSize: 12.5, fontWeight: '800', fontVariant: ['tabular-nums'] },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
    zIndex: 1,
  },
  stripLead: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stripText: { flex: 1, fontSize: 11.5, lineHeight: 16, fontWeight: '600' },
  stripActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 26,
    paddingHorizontal: 8,
    borderRadius: 999,
    borderWidth: 1,
    flexShrink: 0,
  },
  stripActionText: { fontSize: 11, fontWeight: '700' },
  stripCloseBtn: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  stripCloseText: { fontSize: 15, fontWeight: '700', lineHeight: 16 },
  pressed: { opacity: 0.72 },
});
