import React, { useRef } from 'react';
import {
  Animated,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Tabs, usePathname, useRouter, type Href } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BookIcon,
  CompassIcon,
  MicIcon,
  MoonStarsIcon,
  SettingsIcon,
  SunIcon,
  UserIcon,
  WIDE_MAX_WIDTH,
  useReduceMotion,
  useResponsiveLayout,
  type IconProps,
} from '../../src/components';
import { useIndicatorTrack, useSlidingIndicator } from '../../src/components/useSlidingIndicator';
import { useSoftKeyboardVisible } from '../../src/components/useSoftKeyboardVisible';
import {
  FrostedBlurTarget,
  FrostedBlurTargetContext,
  FrostedGlassBackdrop,
  useNativeGlassContainerBg,
} from '../../src/components/FrostedGlassBackdrop';
import {
  DesktopDragSpacer,
  DesktopWindowButtons,
} from '../../src/components/DesktopWindowControls';
import { isTauriDesktop } from '../../src/platform/desktopRuntime';
import { isRealtimeVoiceTransport } from '../../src/domain/types';
import { useAppStore } from '../../src/state/useAppStore';
import { dawnPalette, resolveTouchHitSlop, typography } from '../../src/theme/tokens';
import { useAppTheme } from '../../src/components/useAppTheme';

import { brandArtwork } from '../../src/theme/brandArtwork';
import { presets, tint } from '../../src/theme/presets';
import { PresetTabIcon } from '../../src/components/PresetTabIcon';

type TabRouteName = 'index' | 'store' | 'knowledge' | 'care';

// 浏览器在按下或悬停时先取目标页的代码。仅加载模块，不挂载页面或请求用户的源。
const tabModules = {
  index: () => Promise.all([import('./index'), import('./speak')]),
  store: () => import('./store'),
  knowledge: () => import('./knowledge'),
  care: () => import('./care'),
};
// null 表示已经取回，可与路由同步完成切换。
const warmingTabs = new Map<TabRouteName, Promise<void> | null>();

function warmTab(name: TabRouteName, active: boolean, selected = false) {
  if (Platform.OS !== 'web' || active || warmingTabs.has(name)) return;
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!selected && (network?.saveData || /^(slow-2g|2g|3g)$/.test(network?.effectiveType ?? ''))) return;
  const pending = tabModules[name]().then(
    () => { warmingTabs.set(name, null); },
    () => { warmingTabs.delete(name); },
  );
  warmingTabs.set(name, pending);
}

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

// 触屏按下时开始获取代码并移动指示条。短请求完成后直接进页，避免路由先挂起一轮。
// 慢网由路由显示加载状态。后续输入可以取消尚未提交的跳转。
function useTabSwitch(active: TabRouteName, navigate: (href: Href) => void) {
  const [target, setTarget] = React.useState<TabRouteName | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  React.useLayoutEffect(() => {
    setTarget(null);
    return () => { cancel.current?.(); };
  }, [active]);
  function select(item: TabNavItem) {
    cancel.current?.();
    warmTab(item.name, active === item.name, true);
    const pending = warmingTabs.get(item.name);
    if (Platform.OS !== 'web' || active === item.name || !pending) {
      setTarget(null);
      navigate(item.href);
      return;
    }
    setTarget(item.name);
    const clear = () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', interrupt, true);
      window.removeEventListener('keydown', interrupt, true);
      window.removeEventListener('popstate', interrupt);
      cancel.current = null;
    };
    const interrupt = () => {
      clear();
      setTarget(null);
    };
    const commit = () => {
      if (cancel.current !== clear) return;
      clear();
      navigate(item.href);
    };
    cancel.current = clear;
    window.addEventListener('pointerdown', interrupt, true);
    window.addEventListener('keydown', interrupt, true);
    window.addEventListener('popstate', interrupt);
    // 最多等一次短请求。命中缓存时不进此分支，完成回调也不等计时器。
    const timer = setTimeout(commit, 250);
    void pending.then(commit);
  }
  return { select, activeIndex: getTabIndex(target ?? active) };
}

function WideTopHeader(): React.JSX.Element {
  const pathname = usePathname();
  const router = useRouter();
  const { horizontalPadding, width, height } = useResponsiveLayout();
  const { palette, isDark, toggleTheme, icon } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const hasUpdate = useAppStore(
    (s) => s.updateCheckStatus === 'available' && s.updateRelease !== null
  );
  const activeTab = resolveActiveTab(pathname);
  const { select, activeIndex } = useTabSwitch(activeTab, (href) => router.navigate(href));
  const compactWide = width < 1040;
  const slotWidth = compactWide ? 76 : 86;
  const isDesktopShell = Platform.OS === 'web' && isTauriDesktop();
  const indicatorX = useSlidingIndicator(activeIndex, slotWidth, reduceMotion);

  return (
    <View
      style={[
        styles.topHeader,
        height < 520 && { height: 54 },
        {
          backgroundColor: palette.glassNavBg,
          borderBottomColor: palette.hairline,
        },
        isDesktopShell && [styles.topHeaderDesktop, { backgroundColor: palette.canvas }],
        Platform.OS === 'web'
          ? ({
              backdropFilter: 'blur(22px) saturate(185%)',
              WebkitBackdropFilter: 'blur(22px) saturate(185%)',
              boxShadow: isDark
                ? '0 10px 30px rgba(0, 0, 0, 0.35), inset 0 -1px 0 rgba(255, 255, 255, 0.08)'
                : '0 4px 16px rgba(24, 36, 30, 0.03), inset 0 -1px 0 rgba(255, 255, 255, 0.75)',
            } as Record<string, unknown>)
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
            source={brandArtwork[icon].mark} fadeDuration={0}
            style={styles.brandIcon}
            resizeMode="cover"
          />
          <Text style={[styles.brandName, { color: palette.ink }]}>晴语</Text>
          <Text style={[styles.brandEn, { color: palette.subtle }]}>LumiTalk</Text>
        </Pressable>

        {isDesktopShell ? <DesktopDragSpacer testID="desktop-drag-left" /> : null}

        <View
          style={[
            styles.topNavCapsule,
            {
              width: slotWidth * TAB_ITEMS.length + 10,
              backgroundColor: palette.glassPillBg,
              borderColor: isDark ? palette.hairlineStrong : palette.hairline,
            },
            Platform.OS === 'web'
              ? ({
                  backdropFilter: 'blur(24px) saturate(190%)',
                  WebkitBackdropFilter: 'blur(24px) saturate(190%)',
                  boxShadow: isDark
                    ? '0 8px 28px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.20)'
                    : '0 6px 20px rgba(24, 36, 30, 0.05), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
                } as Record<string, unknown>)
              : null,
          ]}
          {...(Platform.OS === 'web' ? ({ dataSet: { liquidPill: '1' } } as Record<string, unknown>) : null)}
          accessibilityRole="tablist"
          accessibilityLabel="主导航"
        >
          <View
            pointerEvents="none"
            style={[styles.liquidSpecularRim, { backgroundColor: palette.specularRim }]}
          />
          <Animated.View
            pointerEvents="none"
            style={[
              styles.topNavSlidingPill,
              {
                width: slotWidth,
                backgroundColor: palette.pineIndicator,
                borderColor: isDark ? palette.pineBorder : tint(palette.pine, 0.12),
                transform: [{ translateX: indicatorX }],
              },
              Platform.OS === 'web'
                ? ({
                    boxShadow: isDark
                      ? '0 0 18px rgba(76, 224, 168, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.24)'
                      : `0 2px 8px ${tint(palette.pine, 0.08)}, inset 0 1px 0 rgba(255, 255, 255, 0.86)`,
                  } as Record<string, unknown>)
                : null,
            ]}
          />
          {TAB_ITEMS.map((item) => {
            const isActive = activeTab === item.name;
            const IconComp = item.Icon;
            return (
              <Pressable
                key={item.name}
                {...(Platform.OS === 'web' ? { delayPressIn: 0 } : {})}
                onFocus={() => warmTab(item.name, isActive)}
                onHoverIn={() => warmTab(item.name, isActive)}
                onPressIn={() => warmTab(item.name, isActive)}
                onPress={() => select(item)}
                accessibilityRole="tab"
                aria-selected={isActive}
                accessibilityLabel={item.accessibilityLabel}
                style={({ pressed }) => [
                  styles.topNavBtn,
                  { width: slotWidth },
                  pressed && styles.topNavBtnPressed,
                ]}
              >
                {palette.preset === 'classic' ? (
                  <IconComp size={16} color={isActive ? palette.pine : palette.navInactive}
                    strokeWidth={isActive ? 2.1 : 1.75} />
                ) : <PresetTabIcon tab={item.name} palette={palette} active={isActive} />}
                <Text
                  style={[
                    styles.topNavLabel,
                    isActive && styles.topNavLabelActive,
                    { color: isActive ? palette.pine : palette.navInactive },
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
            testID="theme-mode-toggle"
            onPress={() => void toggleTheme()}
            hitSlop={isDesktopShell ? resolveTouchHitSlop(40) : undefined}
            accessibilityRole="button"
            accessibilityLabel={isDark ? '切换到浅色模式' : '切换到深色模式'}
            style={({ pressed }) => [
              styles.avatarBtn,
              {
                backgroundColor: palette.glassPillBg,
                borderColor: palette.hairlineStrong,
              },
              Platform.OS === 'web'
                ? ({
                    backdropFilter: 'blur(18px) saturate(175%)',
                    WebkitBackdropFilter: 'blur(18px) saturate(175%)',
                    boxShadow: isDark
                      ? '0 4px 14px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
                      : '0 2px 8px rgba(24, 36, 30, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.88)',
                  } as Record<string, unknown>)
                : null,
              isDesktopShell && styles.avatarBtnDesktop,
              pressed &&
                (reduceMotion
                  ? styles.avatarBtnPressedStatic
                  : styles.avatarBtnPressed),
            ]}
          >
            {isDark ? (
              <SunIcon color={palette.warm} size={isDesktopShell ? 18 : 20} />
            ) : (
              <MoonStarsIcon color={palette.pine} size={isDesktopShell ? 18 : 20} />
            )}
          </Pressable>
          <Pressable
            onPress={() => router.push('/settings' as Href)}
            hitSlop={isDesktopShell ? resolveTouchHitSlop(40) : undefined}
            accessibilityRole="button"
            accessibilityLabel={hasUpdate ? '打开设置，有新版本可更新' : '打开设置'}
            style={({ pressed }) => [
              styles.avatarBtn,
              {
                backgroundColor: palette.glassPillBg,
                borderColor: palette.hairlineStrong,
              },
              Platform.OS === 'web'
                ? ({
                    backdropFilter: 'blur(18px) saturate(175%)',
                    WebkitBackdropFilter: 'blur(18px) saturate(175%)',
                    boxShadow: isDark
                      ? '0 4px 14px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.16)'
                      : '0 2px 8px rgba(24, 36, 30, 0.04), inset 0 1px 0 rgba(255, 255, 255, 0.88)',
                  } as Record<string, unknown>)
                : null,
              isDesktopShell && styles.avatarBtnDesktop,
              pressed &&
                (reduceMotion
                  ? styles.avatarBtnPressedStatic
                  : styles.avatarBtnPressed),
            ]}
          >
            <SettingsIcon color={palette.pine} size={isDesktopShell ? 18 : 21} />
            {hasUpdate ? (
              <View
                style={[
                  styles.settingsUpdateDot,
                  { backgroundColor: palette.warm, borderColor: palette.surface },
                ]}
              />
            ) : null}
          </Pressable>
          {isDesktopShell ? (
            <>
              <View style={[styles.desktopDivider, { backgroundColor: palette.hairlineStrong }]} />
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
  const { palette, isDark } = useAppTheme();
  const reduceMotion = useReduceMotion();
  const { select, activeIndex } = useTabSwitch(activeTab, onSelect);
  const bottomPad = Math.max(insets.bottom, 12);
  const classic = palette.preset === 'classic';
  const navRadius = presets[palette.preset].corners.navigation;
  const nativePillBg = useNativeGlassContainerBg(
    !classic ? palette.glassPillBg : isDark ? 'rgba(20, 26, 24, 0.88)' : 'rgba(255, 253, 249, 0.90)'
  );

  const { slotWidth, trackProps } = useIndicatorTrack(TAB_ITEMS.length);
  const indicatorX = useSlidingIndicator(activeIndex, slotWidth, reduceMotion);

  const inactiveTabColor = isDark && classic ? '#A5B6AF' : palette.navInactive;
  const scrimTopColor = tint(palette.canvas, 0);
  const scrimMidColor = tint(palette.canvas, isDark ? 0.72 : 0.76);
  const scrimEndColor = palette.canvas;

  return (
    <View
      testID="mobile-bottom-tab-bar"
      pointerEvents="box-none"
      style={[
        styles.bottomOuter,
        isCompact && styles.bottomOuterCompact,
        { paddingBottom: bottomPad },
      ]}
    >
      {/* 全宽底部渐隐遮罩：柔和收束底栏后方与底部手势区空隙，杜绝卡片透字与底缝腰斩漏边 */}
      {Platform.OS === 'web' ? (
        <View
          pointerEvents="none"
          style={[
            styles.bottomScrim,
            {
              backgroundImage: isDark
                ? `linear-gradient(180deg, rgba(11, 14, 17, 0) 0%, rgba(11, 14, 17, 0.72) 40%, ${palette.canvas} 74%, ${palette.canvas} 100%)`
                : `linear-gradient(180deg, rgba(250, 248, 244, 0) 0%, rgba(250, 248, 244, 0.76) 40%, ${palette.canvas} 74%, ${palette.canvas} 100%)`,
            } as unknown as Record<string, unknown>,
          ]}
        />
      ) : (
        <LinearGradient
          pointerEvents="none"
          colors={[scrimTopColor, scrimMidColor, scrimEndColor, scrimEndColor]}
          locations={[0, 0.4, 0.74, 1]}
          style={styles.bottomScrim}
        />
      )}
      <View
        testID="mobile-bottom-tab-pill"
        style={[
          styles.bottomPill,
          {
            borderRadius: navRadius,
            backgroundColor:
              Platform.OS === 'web'
                ? !classic ? palette.glassPillBg : isDark
                  ? 'rgba(16, 22, 20, 0.90)'
                  : 'rgba(255, 253, 249, 0.88)'
                : nativePillBg,
            borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.82)',
          },
          Platform.OS === 'web'
            ? ({
                backgroundImage: !classic
                  ? `linear-gradient(180deg, ${palette.surfaceElevated} 0%, ${palette.glassNavBg} 100%)`
                  : isDark
                  ? 'linear-gradient(180deg, rgba(26, 34, 30, 0.94) 0%, rgba(15, 21, 19, 0.88) 100%)'
                  : 'linear-gradient(180deg, rgba(255, 255, 255, 0.92) 0%, rgba(250, 247, 240, 0.84) 100%)',
                backdropFilter: 'blur(26px) saturate(180%)',
                WebkitBackdropFilter: 'blur(26px) saturate(180%)',
                boxShadow: !classic
                  ? `0 10px 28px ${tint(palette.ink, isDark ? 0.045 : 0.085)}, 0 0 0 1px ${palette.hairline}, inset 0 1px 0 ${palette.specularRim}`
                  : isDark
                  ? '0 12px 34px rgba(0, 0, 0, 0.56), 0 0 18px rgba(53, 211, 148, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.18)'
                  : '0 10px 28px rgba(24, 36, 30, 0.08), 0 0 0 0.75px rgba(25, 94, 71, 0.09), inset 0 1px 0 rgba(255, 255, 255, 0.96)',
              } as Record<string, unknown>)
            : null,
        ]}
        {...(Platform.OS === 'web' ? ({ dataSet: { liquidPill: '1' } } as Record<string, unknown>) : null)}
        accessibilityRole="tablist"
        accessibilityLabel="主导航"
      >
        <FrostedGlassBackdrop
          variant={isDark ? 'dark' : 'paper'}
          kind="pill"
          borderRadius={999}
          webStyleHandled
        />
        {isDark && Platform.OS === 'web' ? (
          <View
            pointerEvents="none"
            style={[
              styles.liquidRibbonGlow,
              {
                backgroundImage:
                  `linear-gradient(90deg, ${tint(palette.pine, 0.10)} 0%, ${palette.ambientGlowSecondary} 50%, ${tint(palette.pine, 0.08)} 100%)`,
              } as unknown as Record<string, unknown>,
            ]}
          />
        ) : null}
        <View
          pointerEvents="none"
          style={[styles.liquidSpecularRim, { backgroundColor: palette.specularRim }]}
        />
        <View style={styles.bottomTrack} {...trackProps}>
          {slotWidth > 0 ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.bottomSlidingPill,
                {
                  borderRadius: navRadius - 4,
                  width: slotWidth,
                  backgroundColor: palette.pineIndicator,
                  borderColor: isDark ? palette.pineBorder : tint(palette.pine, 0.12),
                  transform: [{ translateX: indicatorX }],
                },
                Platform.OS === 'web'
                  ? ({
                      boxShadow: isDark
                        ? `0 0 20px ${tint(palette.pine, 0.24)}, inset 0 1px 0 rgba(255, 255, 255, 0.24)`
                        : `0 2px 8px ${tint(palette.pine, 0.08)}, inset 0 1px 0 rgba(255, 255, 255, 0.86)`,
                    } as Record<string, unknown>)
                  : null,
              ]}
            />
          ) : null}
          {TAB_ITEMS.map((item) => {
            const isActive = activeTab === item.name;
            const IconComp = item.Icon;
            return (
              <Pressable
                key={item.name}
                {...(Platform.OS === 'web' ? { delayPressIn: 0 } : {})}
                onFocus={() => warmTab(item.name, isActive)}
                onHoverIn={() => warmTab(item.name, isActive)}
                onPressIn={() => warmTab(item.name, isActive)}
                onPress={() => select(item)}
                accessibilityRole="tab"
                aria-selected={isActive}
                accessibilityLabel={item.accessibilityLabel}
                style={({ pressed }) => [
                  styles.bottomTabBtn,
                  pressed && (reduceMotion ? styles.avatarBtnPressedStatic : styles.bottomTabBtnPressed),
                ]}
              >
                {palette.preset === 'classic' ? (
                  <IconComp size={16} color={isActive ? palette.pine : inactiveTabColor}
                    strokeWidth={isActive ? 2.0 : 1.75} />
                ) : <PresetTabIcon tab={item.name} palette={palette} active={isActive} />}
                <Text
                  style={[
                    styles.bottomTabLabel,
                    isActive && styles.bottomTabLabelActive,
                    { color: isActive ? palette.pine : inactiveTabColor },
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
  const { palette } = useAppTheme();
  const pathname = usePathname();
  const keyboardVisible = useSoftKeyboardVisible();
  const datasetEpoch = useAppStore(s => s.datasetEpoch);
  const inCall = useAppStore(s => !!s.activeVoiceSessionId && isRealtimeVoiceTransport(s.voiceTransport)
    && !s.voiceQuietTextMode && s.voiceScreenFocused);
  const router = useRouter();
  const tabsBlurTargetRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const activeTab = resolveActiveTab(pathname);
  const showMobileBottomBar = !isWide && !inCall && !keyboardVisible;

  return (
    <View style={[styles.container, { backgroundColor: palette.canvas }]}>
      {isWide && !inCall ? (
        <SafeAreaView edges={['top', 'left', 'right']}>
          <WideTopHeader />
        </SafeAreaView>
      ) : null}
      <View style={styles.tabsFlex}>
        <FrostedBlurTarget targetRef={tabsBlurTargetRef} style={styles.tabsFlex}>
          <Tabs
            key={datasetEpoch}
            screenOptions={{
              headerShown: false,
              freezeOnBlur: true,
              sceneStyle: { backgroundColor: palette.canvas },
            }}
            tabBar={() => null}
          >
            <Tabs.Screen name="index" options={{ title: '对话' }} />
            <Tabs.Screen name="store" options={{ title: '书城' }} />
            <Tabs.Screen name="knowledge" options={{ title: '书架' }} />
            <Tabs.Screen name="care" options={{ title: '我的' }} />
            <Tabs.Screen name="speak" options={{ href: null, title: '对话' }} />
          </Tabs>
        </FrostedBlurTarget>
        {showMobileBottomBar ? (
          <FrostedBlurTargetContext.Provider value={tabsBlurTargetRef}>
            <MobileBottomTabBar
              activeTab={activeTab}
              onSelect={(href) => router.navigate(href)}
            />
          </FrostedBlurTargetContext.Provider>
        ) : null}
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
    position: 'relative',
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
    minHeight: 44,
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
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.12)',
    backgroundColor: DAWN_INDICATOR_DESKTOP,
  },
  topNavBtn: {
    height: 44,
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
    fontWeight: '700',
  },
  topRightTools: {
    minWidth: 152,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  liquidSpecularRim: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    height: 1,
    opacity: 0.9,
    zIndex: 2,
  },
  liquidRibbonGlow: {
    position: 'absolute',
    left: 18,
    right: 18,
    bottom: 0,
    height: 10,
    borderRadius: 999,
    opacity: 0.55,
    zIndex: 0,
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
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'transparent',
    paddingTop: 10,
    paddingHorizontal: 16,
    zIndex: 40,
  },
  bottomScrim: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: -12,
    bottom: 0,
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
    backgroundColor: 'rgba(255, 253, 249, 0.56)',
    borderWidth: 0.75,
    borderColor: 'rgba(255, 255, 255, 0.72)',
    padding: 4,
    ...(Platform.OS !== 'web'
      ? {
          shadowColor: '#18241E',
          shadowOpacity: 0.08,
          shadowRadius: 20,
          shadowOffset: { width: 0, height: 8 },
          elevation: 4,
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
    borderWidth: 1,
    borderColor: 'rgba(25, 94, 71, 0.12)',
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
    lineHeight: 15,
    fontWeight: '500',
    color: NAV_INACTIVE_COLOR,
  },
  bottomTabLabelActive: {
    fontWeight: '700',
  },
});
