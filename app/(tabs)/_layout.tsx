import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ImageSourcePropType,
  type LayoutChangeEvent,
} from 'react-native';
import { Tabs, usePathname, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BookIcon,
  CompassIcon,
  MicIcon,
  SettingsIcon,
  UserIcon,
  WIDE_MAX_WIDTH,
  useReduceMotion,
  useResponsiveLayout,
  type IconProps,
} from '../../src/components';
import { useSoftKeyboardVisible } from '../../src/components/useSoftKeyboardVisible';
import { FrostedGlassBackdrop } from '../../src/components/FrostedGlassBackdrop';
import {
  DesktopDragSpacer,
  DesktopWindowButtons,
} from '../../src/components/DesktopWindowControls';
import { isTauriDesktop } from '../../src/platform/desktopRuntime';
import { isRealtimeVoiceTransport } from '../../src/domain/types';
import { useAppStore } from '../../src/state/useAppStore';
import { dawnPalette, resolveTouchHitSlop, typography } from '../../src/theme/tokens';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const BRAND_ICON: ImageSourcePropType = require('../../assets/brand/signature.png');

type TabRouteName = 'index' | 'store' | 'knowledge' | 'care';

interface TabNavItem {
  readonly name: TabRouteName;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly href: Href;
  readonly Icon: React.ComponentType<IconProps>;
}

// 1A 朝霞书语 · Dawn Mist 统一色板（引用 src/theme/tokens.ts）
const DAWN_BG = dawnPalette.canvas;
const DAWN_INK = dawnPalette.ink;
const DAWN_PINE = dawnPalette.pine;
const DAWN_INDICATOR_DESKTOP = dawnPalette.pineIndicator;
const DAWN_HAIRLINE = dawnPalette.hairline;
const NAV_INACTIVE_COLOR = dawnPalette.navInactive;

const TAB_ITEMS: readonly TabNavItem[] = [
  {
    name: 'index',
    label: '对话',
    accessibilityLabel: '对话，语音练习首页',
    href: '/(tabs)' as Href,
    Icon: MicIcon,
  },
  {
    name: 'store',
    label: '书城',
    accessibilityLabel: '书城，精选书单与在线书库',
    href: '/(tabs)/store' as Href,
    Icon: CompassIcon,
  },
  {
    name: 'knowledge',
    label: '书架',
    accessibilityLabel: '书架，我的藏书与读书笔记',
    href: '/(tabs)/knowledge' as Href,
    Icon: BookIcon,
  },
  {
    name: 'care',
    label: '我的',
    accessibilityLabel: '我的，兴趣偏好与个人中心',
    href: '/(tabs)/care' as Href,
    Icon: UserIcon,
  },
];

function resolveActiveTab(pathname: string): TabRouteName {
  if (pathname.includes('/store')) return 'store';
  if (pathname.includes('/knowledge')) return 'knowledge';
  if (pathname.includes('/care')) return 'care';
  if (pathname.includes('/speak')) return 'index';
  return 'index';
}

function getTabIndex(tab: TabRouteName): number {
  const idx = TAB_ITEMS.findIndex((item) => item.name === tab);
  return idx >= 0 ? idx : 0;
}

function WideTopHeader(): React.JSX.Element {
  const pathname = usePathname();
  const router = useRouter();
  const { horizontalPadding, width } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const hasUpdate = useAppStore(
    (s) => s.updateCheckStatus === 'available' && s.updateRelease !== null
  );
  const activeTab = resolveActiveTab(pathname);
  const activeIndex = getTabIndex(activeTab);
  const compactWide = width < 1040;
  const slotWidth = compactWide ? 76 : 86;
  const useNativeDriver = Platform.OS !== 'web';
  const isDesktopShell = Platform.OS === 'web' && isTauriDesktop();

  const indicatorX = useRef(new Animated.Value(activeIndex * slotWidth)).current;

  useEffect(() => {
    indicatorX.stopAnimation();
    const target = activeIndex * slotWidth;
    if (reduceMotion) {
      indicatorX.setValue(target);
      return;
    }
    const anim = Animated.spring(indicatorX, {
      toValue: target,
      damping: 20,
      stiffness: 240,
      mass: 0.78,
      useNativeDriver,
    });
    anim.start();
    return () => {
      anim.stop();
    };
  }, [activeIndex, indicatorX, reduceMotion, slotWidth, useNativeDriver]);

  return (
    <View
      style={[
        styles.topHeader,
        isDesktopShell && styles.topHeaderDesktop,
        Platform.OS === 'web'
          ? ({ backdropFilter: 'blur(18px)' } as Record<string, unknown>)
          : null,
      ]}
    >
      <View
        style={[
          styles.topHeaderInner,
          isDesktopShell
            ? {
                paddingLeft: Math.min(28, horizontalPadding),
                paddingRight: 12,
              }
            : {
                maxWidth: WIDE_MAX_WIDTH + horizontalPadding * 2,
                paddingHorizontal: horizontalPadding,
              },
        ]}
      >
        <Pressable
          onPress={() => router.navigate('/(tabs)' as Href)}
          accessibilityRole="button"
          accessibilityLabel="晴语 LumiTalk 对话首页"
          style={[styles.brandBlock, isDesktopShell && { minWidth: 172 }]}
        >
          <Image
            source={BRAND_ICON}
            style={styles.brandIcon}
            resizeMode="cover"
          />
          <Text style={styles.brandName}>晴语</Text>
          <Text style={styles.brandEn}>LumiTalk</Text>
        </Pressable>

        {isDesktopShell ? <DesktopDragSpacer testID="desktop-drag-left" /> : null}

        <View
          style={[
            styles.topNavCapsule,
            { width: slotWidth * TAB_ITEMS.length + 8 },
            Platform.OS === 'web'
              ? ({ backdropFilter: 'blur(16px)' } as Record<string, unknown>)
              : null,
          ]}
          accessibilityRole="tablist"
        >
          <Animated.View
            pointerEvents="none"
            style={[
              styles.topNavSlidingPill,
              {
                width: slotWidth,
                transform: [{ translateX: indicatorX }],
              },
            ]}
          />
          {TAB_ITEMS.map((item) => {
            const isActive = activeTab === item.name;
            const IconComp = item.Icon;
            return (
              <Pressable
                key={item.name}
                onPress={() => router.navigate(item.href)}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={item.accessibilityLabel}
                style={({ pressed }) => [
                  styles.topNavBtn,
                  { width: slotWidth },
                  pressed && styles.topNavBtnPressed,
                ]}
              >
                <IconComp
                  size={16}
                  color={isActive ? DAWN_PINE : NAV_INACTIVE_COLOR}
                  strokeWidth={isActive ? 2.1 : 1.75}
                />
                <Text
                  style={[
                    styles.topNavLabel,
                    isActive && styles.topNavLabelActive,
                  ]}
                  numberOfLines={1}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {isDesktopShell ? <DesktopDragSpacer testID="desktop-drag-right" /> : null}

        <View style={[styles.topRightTools, isDesktopShell && styles.topRightToolsDesktop]}>
          <Pressable
            onPress={() => router.push('/settings' as Href)}
            hitSlop={isDesktopShell ? resolveTouchHitSlop(40) : undefined}
            accessibilityRole="button"
            accessibilityLabel={hasUpdate ? '打开设置，有新版本可更新' : '打开设置'}
            style={({ pressed }) => [
              styles.avatarBtn,
              isDesktopShell && styles.avatarBtnDesktop,
              pressed &&
                (reduceMotion
                  ? styles.avatarBtnPressedStatic
                  : styles.avatarBtnPressed),
            ]}
          >
            <SettingsIcon color={DAWN_PINE} size={isDesktopShell ? 18 : 21} />
            {hasUpdate ? <View style={styles.settingsUpdateDot} /> : null}
          </Pressable>
          {isDesktopShell ? (
            <>
              <View style={styles.desktopDivider} />
              <DesktopWindowButtons />
            </>
          ) : null}
        </View>
      </View>
    </View>
  );
}

interface CustomBottomTabBarProps {
  activeTab: TabRouteName;
  onSelect: (href: Href) => void;
}

function MobileBottomTabBar({
  activeTab,
  onSelect,
}: CustomBottomTabBarProps): React.JSX.Element {
  const insets = useSafeAreaInsets();
  const { isCompact } = useResponsiveLayout();
  const reduceMotion = useReduceMotion();
  const activeIndex = getTabIndex(activeTab);
  const bottomPad = Math.max(insets.bottom, 12);
  const useNativeDriver = Platform.OS !== 'web';

  const [trackWidth, setTrackWidth] = useState(0);
  const indicatorX = useRef(new Animated.Value(0)).current;
  const hasMeasuredRef = useRef(false);

  const slotWidth = trackWidth > 0 ? trackWidth / TAB_ITEMS.length : 0;

  useEffect(() => {
    if (slotWidth <= 0) return;
    const target = activeIndex * slotWidth;
    indicatorX.stopAnimation();
    if (!hasMeasuredRef.current || reduceMotion) {
      hasMeasuredRef.current = true;
      indicatorX.setValue(target);
      return;
    }
    const anim = Animated.spring(indicatorX, {
      toValue: target,
      damping: 20,
      stiffness: 240,
      mass: 0.78,
      useNativeDriver,
    });
    anim.start();
    return () => {
      anim.stop();
    };
  }, [activeIndex, indicatorX, reduceMotion, slotWidth, useNativeDriver]);

  const handleTrackLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0 && Math.abs(nextWidth - trackWidth) > 0.5) {
      setTrackWidth(nextWidth);
    }
  };

  return (
    <View
      style={[
        styles.bottomOuter,
        isCompact && styles.bottomOuterCompact,
        { paddingBottom: bottomPad },
      ]}
    >
      <View
        style={[
          styles.bottomPill,
          Platform.OS === 'ios' && { backgroundColor: 'transparent' },
          Platform.OS === 'web'
            ? ({
                backdropFilter: 'blur(26px) saturate(195%)',
                WebkitBackdropFilter: 'blur(26px) saturate(195%)',
                boxShadow:
                  '0 8px 26px rgba(24, 36, 30, 0.06), 0 1px 2px rgba(24, 36, 30, 0.03), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
              } as Record<string, unknown>)
            : null,
        ]}
        accessibilityRole="tablist"
      >
        <FrostedGlassBackdrop variant="paper" kind="pill" borderRadius={999} webStyleHandled />
        <View style={styles.bottomTrack} onLayout={handleTrackLayout}>
          {slotWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.bottomSlidingPill,
                {
                  width: slotWidth,
                  transform: [{ translateX: indicatorX }],
                },
              ]}
            />
          ) : null}
          {TAB_ITEMS.map((item) => {
            const isActive = activeTab === item.name;
            const IconComp = item.Icon;
            return (
              <Pressable
                key={item.name}
                onPress={() => onSelect(item.href)}
                accessibilityRole="tab"
                accessibilityState={{ selected: isActive }}
                accessibilityLabel={item.accessibilityLabel}
                style={({ pressed }) => [
                  styles.bottomTabBtn,
                  pressed && styles.bottomTabBtnPressed,
                ]}
              >
                <IconComp
                  size={16}
                  color={isActive ? DAWN_PINE : NAV_INACTIVE_COLOR}
                  strokeWidth={isActive ? 2.0 : 1.75}
                />
                <Text
                  style={[
                    styles.bottomTabLabel,
                    isActive && styles.bottomTabLabelActive,
                  ]}
                  numberOfLines={1}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

export default function TabsLayout(): React.JSX.Element {
  const { isWide } = useResponsiveLayout();
  const keyboardVisible = useSoftKeyboardVisible();
  const datasetEpoch = useAppStore(s => s.datasetEpoch);
  const inCall = useAppStore(s => !!s.activeVoiceSessionId && isRealtimeVoiceTransport(s.voiceTransport)
    && !s.voiceQuietTextMode && s.voiceScreenFocused);
  const router = useRouter();

  return (
    <View style={styles.container}>
      {isWide && !inCall ? <WideTopHeader /> : null}
      <View style={styles.tabsFlex}>
        <Tabs
          key={datasetEpoch}
          screenOptions={{
            headerShown: false,
            freezeOnBlur: true,
            sceneStyle: { backgroundColor: DAWN_BG },
          }}
          tabBar={(props) => {
            if (isWide || inCall || keyboardVisible) return null;
            const currentRoute = props.state.routes[props.state.index]?.name;
            const activeTab: TabRouteName =
              currentRoute === 'store' ||
              currentRoute === 'knowledge' ||
              currentRoute === 'care'
                ? currentRoute
                : 'index';
            return (
              <MobileBottomTabBar
                activeTab={activeTab}
                onSelect={(href) => router.navigate(href)}
              />
            );
          }}
        >
          <Tabs.Screen name="index" options={{ title: '对话' }} />
          <Tabs.Screen name="store" options={{ title: '书城' }} />
          <Tabs.Screen name="knowledge" options={{ title: '书架' }} />
          <Tabs.Screen name="care" options={{ title: '我的' }} />
          <Tabs.Screen name="speak" options={{ href: null, title: '对话' }} />
        </Tabs>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: DAWN_BG,
  },
  tabsFlex: {
    flex: 1,
  },
  topHeader: {
    height: 72,
    backgroundColor: 'rgba(250, 248, 244, 0.92)',
    borderBottomWidth: 0.75,
    borderBottomColor: 'rgba(25, 74, 59, 0.08)',
    justifyContent: 'center',
  },
  topHeaderDesktop: {
    height: 64,
    backgroundColor: DAWN_BG,
  },
  topHeaderInner: {
    width: '100%',
    height: '100%',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 152,
  },
  brandIcon: {
    width: 36,
    height: 36,
  },
  brandName: {
    fontFamily: typography.fontFamily.serif,
    fontSize: 22,
    fontWeight: '700',
    color: DAWN_INK,
    letterSpacing: 0.8,
  },
  brandEn: {
    fontSize: 13,
    fontWeight: '600',
    color: '#6C7570',
    marginTop: 4,
  },
  topNavCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 4,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.78)',
    borderWidth: 0.75,
    borderColor: DAWN_HAIRLINE,
    shadowColor: '#18241E',
    shadowOpacity: 0.04,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 3 },
    elevation: 1,
    position: 'relative',
  },
  topNavSlidingPill: {
    position: 'absolute',
    left: 4,
    top: 4,
    bottom: 4,
    borderRadius: 999,
    backgroundColor: DAWN_INDICATOR_DESKTOP,
  },
  topNavBtn: {
    height: 36,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 999,
    zIndex: 1,
  },
  topNavBtnPressed: {
    opacity: 0.76,
  },
  topNavLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: NAV_INACTIVE_COLOR,
  },
  topNavLabelActive: {
    color: DAWN_PINE,
    fontWeight: '700',
  },
  topRightTools: {
    minWidth: 152,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  topRightToolsDesktop: {
    minWidth: 172,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  avatarBtnDesktop: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  desktopDivider: {
    width: 1,
    height: 16,
    backgroundColor: 'rgba(25, 74, 59, 0.12)',
    marginHorizontal: 4,
  },
  avatarBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    padding: 2,
    borderWidth: 1,
    borderColor: 'rgba(25, 74, 59, 0.14)',
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarBtnPressed: {
    opacity: 0.85,
    transform: [{ scale: 0.95 }],
  },
  avatarBtnPressedStatic: {
    opacity: 0.85,
  },
  settingsUpdateDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: dawnPalette.warm,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  bottomOuter: {
    backgroundColor: DAWN_BG,
    paddingTop: 4,
    paddingHorizontal: 16,
  },
  bottomOuterCompact: {
    paddingHorizontal: 16,
  },
  bottomPill: {
    position: 'relative',
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    borderRadius: 999,
    overflow: 'hidden',
    backgroundColor: Platform.OS === 'android' ? 'rgba(255, 254, 252, 0.95)' : 'rgba(255, 255, 255, 0.82)',
    borderWidth: 0.5,
    borderColor: 'rgba(25, 74, 59, 0.08)',
    padding: 4,
    ...(Platform.OS !== 'web'
      ? {
          shadowColor: '#18241E',
          shadowOpacity: 0.045,
          shadowRadius: 18,
          shadowOffset: { width: 0, height: 6 },
          elevation: 2,
        }
      : null),
  },
  bottomTrack: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'relative',
    zIndex: 1,
  },
  bottomSlidingPill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: 999,
    backgroundColor: 'rgba(25, 74, 59, 0.09)',
  },
  bottomTabBtn: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: 999,
    zIndex: 1,
  },
  bottomTabBtnPressed: {
    opacity: 0.82,
    transform: [{ scale: 0.93 }],
  },
  bottomTabLabel: {
    fontSize: 12,
    lineHeight: 13,
    fontWeight: '500',
    color: NAV_INACTIVE_COLOR,
  },
  bottomTabLabelActive: {
    color: DAWN_PINE,
    fontWeight: '700',
  },
});
