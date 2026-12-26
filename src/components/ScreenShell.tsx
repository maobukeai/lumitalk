import React, { useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type RefreshControlProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import {
  SafeAreaInsetsContext,
  SafeAreaView,
  type Edge,
} from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import type { MasteryLevel } from '../domain/types';
import {
  breakpoints,
  colors,
  dawnPalette,
  elevation,
  obsidianPalette,
  radius,
  resolveLayoutBreakpoint,
  resolveTouchHitSlop,
  spacing,
  type LayoutBreakpoint,
} from '../theme/tokens';
import { useAppTheme } from './useAppTheme';
import { useModalViewport } from './useSoftKeyboardVisible';
import { MOBILE_TAB_BAR_HEIGHT, sheetMetrics, tabContentInset } from '../theme/viewport';
import { FrostedGlassBackdrop } from './FrostedGlassBackdrop';
import { BackIcon } from './Icons';
import { isTauriDesktop } from '../platform/desktopRuntime';

export const MEDIUM_BREAKPOINT = breakpoints.medium;
export const WIDE_BREAKPOINT = breakpoints.expanded;
export const LARGE_BREAKPOINT = breakpoints.large;
export const XLARGE_BREAKPOINT = breakpoints.xlarge;
export const WIDE_MAX_WIDTH = 1200;
export const MEDIUM_MAX_WIDTH = 768;
export const NARROW_DETAIL_MAX_WIDTH = 768;
export const MOBILE_MAX_WIDTH = 592;
export { MOBILE_TAB_BAR_CLEARANCE, MOBILE_TAB_BAR_HEIGHT } from '../theme/viewport';

export function useTabContentInset(isWide: boolean): number {
  const insets = useContext(SafeAreaInsetsContext);
  return tabContentInset(isWide, insets?.bottom ?? 0);
}

export interface FramedWebMobileSafeInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface FramedWebMobileSpec {
  readonly enabled: boolean;
  readonly id: 'default' | 'oppox9' | 'custom';
  readonly label: string;
  readonly physicalLabel: string;
  readonly width: number;
  readonly height: number;
  readonly cutout: 'island' | 'punch_hole';
  readonly bezelPad: number;
  readonly safeInsets: FramedWebMobileSafeInsets;
}

const PREVIEW_SESSION_STORAGE_KEY = 'lumitalk.web_phone_preview_spec.v2';

export const OPPO_FIND_X9_SPEC: FramedWebMobileSpec = {
  enabled: true,
  id: 'oppox9',
  label: 'OPPO Find X9',
  physicalLabel: '6.59" · 1256×2760 · ColorOS sw360dp',
  // ColorOS 1.5K 屏默认 smallestWidth=360dp（有效倍率 1256/360≈3.49×），
  // 按真实机身比例 2760/1256=2.1975 折算为 360×791 dp，并注入真机状态栏/手势条安全区
  width: 360,
  height: 791,
  cutout: 'punch_hole',
  bezelPad: 7,
  safeInsets: { top: 42, right: 0, bottom: 18, left: 0 },
};

const DEFAULT_PHONE_SPEC: FramedWebMobileSpec = {
  enabled: true,
  id: 'default',
  label: '手机预览',
  physicalLabel: '400×852 dp',
  width: 400,
  height: 852,
  cutout: 'island',
  bezelPad: 8,
  safeInsets: { top: 44, right: 0, bottom: 20, left: 0 },
};

const DISABLED_PHONE_SPEC: FramedWebMobileSpec = {
  enabled: false,
  id: 'default',
  label: '',
  physicalLabel: '',
  width: 400,
  height: 852,
  cutout: 'island',
  bezelPad: 8,
  safeInsets: { top: 0, right: 0, bottom: 0, left: 0 },
};

function clampPreviewDim(raw: string | null, min: number, max: number): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function resolveFramedWebMobileSpecFromSearch(search: string): FramedWebMobileSpec | null {
  const params = new URLSearchParams(search);
  const preview = (params.get('preview') ?? '').trim().toLowerCase();
  const device = (params.get('device') ?? '').trim().toLowerCase();
  const customW = clampPreviewDim(params.get('w'), 320, 480);
  const customH = clampPreviewDim(params.get('h'), 560, 1080);

  if (preview === 'off' || preview === 'desktop') {
    return DISABLED_PHONE_SPEC;
  }

  if (
    preview === 'oppox9' ||
    preview === 'oppo-find-x9' ||
    preview === 'findx9' ||
    (preview === 'phone' && (device === 'oppox9' || device === 'oppo-find-x9' || device === 'findx9'))
  ) {
    return {
      ...OPPO_FIND_X9_SPEC,
      ...(customW ? { width: customW } : {}),
      ...(customH ? { height: customH } : {}),
    };
  }

  if (preview === 'phone') {
    if (customW || customH) {
      const width = customW ?? DEFAULT_PHONE_SPEC.width;
      const height = customH ?? DEFAULT_PHONE_SPEC.height;
      return {
        ...DEFAULT_PHONE_SPEC,
        id: 'custom',
        label: '自定义手机',
        physicalLabel: `${width}×${height} dp`,
        width,
        height,
      };
    }
    return DEFAULT_PHONE_SPEC;
  }

  return null;
}

function readInitialFramedWebMobileSpec(): FramedWebMobileSpec {
  if (Platform.OS !== 'web' || typeof location === 'undefined') {
    return DISABLED_PHONE_SPEC;
  }
  try {
    const fromUrl = resolveFramedWebMobileSpecFromSearch(location.search);
    if (fromUrl) {
      if (!fromUrl.enabled) {
        try {
          globalThis.sessionStorage?.removeItem(PREVIEW_SESSION_STORAGE_KEY);
        } catch {}
        return DISABLED_PHONE_SPEC;
      }
      try {
        globalThis.sessionStorage?.setItem(PREVIEW_SESSION_STORAGE_KEY, JSON.stringify(fromUrl));
      } catch {}
      return fromUrl;
    }

    const stored = globalThis.sessionStorage?.getItem(PREVIEW_SESSION_STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<FramedWebMobileSpec>;
      if (
        parsed &&
        parsed.enabled === true &&
        typeof parsed.width === 'number' &&
        typeof parsed.height === 'number'
      ) {
        const base = parsed.id === 'oppox9' ? OPPO_FIND_X9_SPEC : DEFAULT_PHONE_SPEC;
        return {
          ...base,
          ...parsed,
          safeInsets: {
            ...base.safeInsets,
            ...(parsed.safeInsets ?? {}),
          },
          enabled: true,
        };
      }
    }
  } catch {
    // 忽略受限存储或 URL 解析异常
  }
  return DISABLED_PHONE_SPEC;
}

const activePhonePreviewSpec = readInitialFramedWebMobileSpec();
const previewPhone = activePhonePreviewSpec.enabled;
export const MOBILE_WEB_FRAME_WIDTH = activePhonePreviewSpec.width;
export const MOBILE_WEB_FRAME_MAX_HEIGHT = activePhonePreviewSpec.height;
export const MOBILE_WEB_FRAME_BREAKPOINT = previewPhone ? 460 : Number.POSITIVE_INFINITY;

export function getFramedWebMobileSpec(): FramedWebMobileSpec {
  return activePhonePreviewSpec;
}

export function resolveFramedWebMobileScale(
  windowWidth: number,
  windowHeight: number,
  spec: FramedWebMobileSpec = activePhonePreviewSpec
): number {
  const outerW = spec.width + spec.bezelPad * 2;
  const outerH = spec.height + spec.bezelPad * 2;
  const availW = Math.max(240, windowWidth - 28);
  // 垂直预留 64px（上下各 32px），保持机身严格居中且底部机型标牌永不被遮挡裁切
  const availH = Math.max(360, windowHeight - 64);
  return Math.min(1, Math.max(0.5, Math.min(availW / outerW, availH / outerH)));
}

export interface ResponsiveLayoutInfo {
  width: number;
  height: number;
  /** Material Design 3 五档官方断点 */
  breakpoint: LayoutBreakpoint;
  /** Medium 平板/折叠屏竖屏（600–839px） */
  isMedium: boolean;
  /** Expanded 及以上（>=840px），启用桌面顶栏与双栏/多栏骨架 */
  isWide: boolean;
  /** Large 及以上（>=1200px），桌面常规/宽屏 */
  isLarge: boolean;
  /** 极窄手机屏（<=375px） */
  isCompact: boolean;
  /** 严格落在 4px/8px 阶梯的水平安全边距 */
  horizontalPadding: number;
}

export function useResponsiveLayout(): ResponsiveLayoutInfo {
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  if (previewPhone && windowWidth > MOBILE_WEB_FRAME_BREAKPOINT) {
    // 始终保持目标机型的真实逻辑宽高（外层容器按窗口高度等比缩放，避免被桌面窗口压扁变形）
    const effectiveWidth = MOBILE_WEB_FRAME_WIDTH;
    const effectiveHeight = MOBILE_WEB_FRAME_MAX_HEIGHT;
    const isCompact = effectiveWidth <= 375;
    return {
      width: effectiveWidth,
      height: effectiveHeight,
      breakpoint: 'compact',
      isMedium: false,
      isWide: false,
      isLarge: false,
      isCompact,
      horizontalPadding: 16,
    };
  }

  const breakpoint = resolveLayoutBreakpoint(windowWidth);
  const isMedium = breakpoint === 'medium';
  const isWide = windowWidth >= WIDE_BREAKPOINT;
  const isLarge = windowWidth >= LARGE_BREAKPOINT;
  const isCompact = windowWidth <= 375;
  const horizontalPadding =
    breakpoint === 'xlarge'
      ? 48
      : breakpoint === 'large'
        ? 32
        : breakpoint === 'expanded' || breakpoint === 'medium'
          ? 24
          : 16;

  return {
    width: windowWidth,
    height: windowHeight,
    breakpoint,
    isMedium,
    isWide,
    isLarge,
    isCompact,
    horizontalPadding,
  };
}

// Cards, controls and the voice orb share one system subscription. A delayed native
// read must never overwrite a newer accessibility event or a remounted listener.
const motionListeners = new Set<() => void>();
let motionValue = false;
let stopMotionListener: (() => void) | undefined;

function motionQuery() {
  return Platform.OS === 'web' && typeof window !== 'undefined'
    ? window.matchMedia?.('(prefers-reduced-motion: reduce)')
    : undefined;
}

function getMotionValue(): boolean {
  return motionListeners.size ? motionValue : (motionQuery()?.matches ?? motionValue);
}

function listenForMotion() {
  const notify = (enabled: boolean) => {
    if (motionValue === enabled) return;
    motionValue = enabled;
    motionListeners.forEach(update => update());
  };
  const query = motionQuery();
  if (query) {
    const change = (event: MediaQueryListEvent) => notify(event.matches);
    motionValue = query.matches;
    if (query.addEventListener) {
      query.addEventListener('change', change);
      return () => query.removeEventListener('change', change);
    }
    query.addListener(change);
    return () => query.removeListener(change);
  }

  let pending = true;
  const subscription = AccessibilityInfo?.addEventListener?.('reduceMotionChanged', enabled => {
    pending = false;
    notify(enabled);
  });
  AccessibilityInfo?.isReduceMotionEnabled?.().then(enabled => {
    if (pending) notify(enabled);
  }).catch(() => {});
  return () => {
    pending = false;
    subscription?.remove();
  };
}

function subscribeMotion(update: () => void) {
  motionListeners.add(update);
  if (motionListeners.size === 1) stopMotionListener = listenForMotion();
  return () => {
    motionListeners.delete(update);
    if (!motionListeners.size) {
      stopMotionListener?.();
      stopMotionListener = undefined;
    }
  };
}

const noMotionListener = () => () => {};

export function useReduceMotion(override?: boolean): boolean {
  const system = useSyncExternalStore(
    override === undefined ? subscribeMotion : noMotionListener,
    getMotionValue,
    () => false,
  );
  return override ?? system;
}

// ---------------------------------------------------------------------------
// ScreenShell & TwoColLayout
// ---------------------------------------------------------------------------

export interface ScreenShellProps {
  children: React.ReactNode;
  /** 'workspace' 宽屏展开至 1140px，'reading' 宽屏收敛至 760px */
  maxWidthVariant?: 'workspace' | 'reading';
  scrollable?: boolean;
  /** 可滚动时也让内容容器撑满视口高度，便于居中/底对齐排版 */
  fillContent?: boolean;
  safeEdges?: readonly Edge[];
  footer?: React.ReactNode;
  footerTransparent?: boolean;
  refreshControl?: React.ReactElement<RefreshControlProps>;
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  scrollEventThrottle?: number;
  style?: StyleProp<ViewStyle>;
  contentContainerStyle?: StyleProp<ViewStyle>;
  testID?: string;
}

export function ScreenShell({
  children,
  maxWidthVariant = 'workspace',
  scrollable = true,
  fillContent = false,
  safeEdges = ['top', 'left', 'right'],
  footer,
  footerTransparent = false,
  refreshControl,
  onScroll,
  scrollEventThrottle,
  style,
  contentContainerStyle,
  testID,
}: ScreenShellProps): React.JSX.Element {
  const { width: windowWidth } = useWindowDimensions();
  const { isWide, isMedium, horizontalPadding } = useResponsiveLayout();
  const { palette, isDark } = useAppTheme();
  const safeInsets = useContext(SafeAreaInsetsContext);
  // 若外层已向 SafeAreaInsetsContext 注入真机安全区（top > 0），由 SafeAreaView 统一承担顶部留白，避免双重加高
  const hasInjectedTopInset = (safeInsets?.top ?? 0) > 0;
  const webStatusTopPad =
    Platform.OS === 'web' &&
    !isTauriDesktop() &&
    !hasInjectedTopInset &&
    windowWidth > MOBILE_WEB_FRAME_BREAKPOINT
      ? 36
      : 0;
  const maxWidth = isWide
    ? maxWidthVariant === 'reading'
      ? NARROW_DETAIL_MAX_WIDTH
      : WIDE_MAX_WIDTH
    : isMedium
      ? MEDIUM_MAX_WIDTH
      : MOBILE_MAX_WIDTH;

  const innerStyle: ViewStyle = {
    width: '100%',
    maxWidth,
    alignSelf: 'center',
    ...(fillContent ? { flexGrow: 1 } : null),
  };

  return (
    <SafeAreaView
      edges={safeEdges}
      style={[
        styles.shellRoot,
        { backgroundColor: palette.canvas },
        isDark && Platform.OS === 'web'
          ? ({
              backgroundImage:
                'radial-gradient(ellipse 68% 36% at 50% -6%, rgba(76, 224, 168, 0.11) 0%, rgba(90, 152, 255, 0.05) 45%, transparent 78%)',
            } as unknown as ViewStyle)
          : null,
        webStatusTopPad > 0 && { paddingTop: webStatusTopPad },
        style,
      ]}
      testID={testID}
    >
      {scrollable ? (
        <ScrollView
          style={styles.scrollFlex}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: horizontalPadding,
              paddingTop: isWide ? 24 : 12,
              paddingBottom: isWide ? 48 : 32,
            },
            contentContainerStyle,
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={refreshControl}
          onScroll={onScroll}
          scrollEventThrottle={onScroll ? (scrollEventThrottle ?? 200) : undefined}
        >
          <View style={innerStyle}>{children}</View>
        </ScrollView>
      ) : (
        <View
          style={[
            styles.scrollFlex,
            {
              paddingHorizontal: horizontalPadding,
              paddingTop: isWide ? 24 : 12,
              paddingBottom: isWide ? 24 : 16,
            },
            contentContainerStyle,
          ]}
        >
          <View style={[styles.scrollFlex, innerStyle]}>{children}</View>
        </View>
      )}
      {footer ? (
        <View
          style={[
            styles.footerWrap,
            { backgroundColor: footerTransparent ? 'transparent' : palette.canvas },
          ]}
        >
          {footer}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export interface TwoColLayoutProps {
  left: React.ReactNode;
  right: React.ReactNode;
  /** equal = 1:1, balanced = 1.08:1, heroAside = 1.92:1 */
  ratio?: 'equal' | 'balanced' | 'heroAside';
  gap?: number;
  style?: StyleProp<ViewStyle>;
  leftStyle?: StyleProp<ViewStyle>;
  rightStyle?: StyleProp<ViewStyle>;
}

export function TwoColLayout({
  left,
  right,
  ratio = 'balanced',
  gap,
  style,
  leftStyle,
  rightStyle,
}: TwoColLayoutProps): React.JSX.Element {
  const { isWide } = useResponsiveLayout();
  const { spacingProfile } = useAppTheme();
  const resolvedGap = gap ?? (isWide ? spacingProfile.sectionGap : spacingProfile.cardGap);

  if (!isWide) {
    return (
      <View style={[styles.twoColStacked, { gap: resolvedGap }, style]}>
        <View style={[styles.colBase, leftStyle]}>{left}</View>
        <View style={[styles.colBase, rightStyle]}>{right}</View>
      </View>
    );
  }

  const leftFlex = ratio === 'heroAside' ? 1.92 : ratio === 'balanced' ? 1.08 : 1;
  const rightFlex = 1;

  return (
    <View style={[styles.twoColWide, { gap: resolvedGap }, style]}>
      <View style={[styles.colBase, { flex: leftFlex }, leftStyle]}>{left}</View>
      <View style={[styles.colBase, { flex: rightFlex }, rightStyle]}>{right}</View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// PageHeader & SubpageBar
// ---------------------------------------------------------------------------

export interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  titleAccessory?: React.ReactNode;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  titleAccessory,
  right,
  style,
}: PageHeaderProps): React.JSX.Element {
  const { isWide } = useResponsiveLayout();
  const { palette } = useAppTheme();

  return (
    <View style={[styles.pageHeader, isWide && styles.pageHeaderWide, style]}>
      <View style={styles.pageHeaderCopy}>
        {eyebrow ? <Text style={[styles.eyebrow, { color: palette.muted }]}>{eyebrow}</Text> : null}
        <View style={styles.pageTitleRow}>
          <Text
            style={[styles.pageTitle, isWide && styles.pageTitleWide, { color: palette.ink }]}
            accessibilityRole="header"
          >
            {title}
          </Text>
          {titleAccessory ? (
            <View style={styles.pageTitleAccessory}>{titleAccessory}</View>
          ) : null}
        </View>
        {subtitle ? (
          <Text style={[styles.pageSubtitle, isWide && styles.pageSubtitleWide, { color: palette.muted }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.pageHeaderRight}>{right}</View> : null}
    </View>
  );
}

export interface SubpageBarProps {
  title: string;
  onBack: () => void;
  backLabel?: string;
  right?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function SubpageBar({
  title,
  onBack,
  backLabel = '返回',
  right,
  style,
}: SubpageBarProps): React.JSX.Element {
  const { isWide } = useResponsiveLayout();
  const { palette, isDark } = useAppTheme();

  return (
    <View style={[styles.subpageBar, isWide && styles.subpageBarWide, style]}>
      <Pressable
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={backLabel}
        style={({ pressed }) => [
          styles.iconBtn,
          {
            backgroundColor: isDark ? palette.glassPillBg : palette.surface,
            borderColor: isDark ? palette.hairlineStrong : palette.hairline,
          },
          isDark && Platform.OS === 'web'
            ? ({
                backdropFilter: 'blur(18px) saturate(175%)',
                WebkitBackdropFilter: 'blur(18px) saturate(175%)',
                boxShadow:
                  '0 4px 14px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.16)',
              } as unknown as ViewStyle)
            : null,
          pressed && { backgroundColor: palette.surfaceSubtle },
        ]}
      >
        <BackIcon size={20} color={palette.ink} />
      </Pressable>
      <Text
        style={[styles.subpageTitle, isWide && styles.subpageTitleWide, { color: palette.ink }]}
        numberOfLines={1}
        accessibilityRole="header"
      >
        {title}
      </Text>
      {right ? (
        <View style={styles.subpageRight}>{right}</View>
      ) : (
        <View style={styles.subpagePlaceholder} />
      )}
    </View>
  );
}

// ---------------------------------------------------------------------------
// PaperCard
// ---------------------------------------------------------------------------

export type PaperCardVariant = 'surface' | 'subtle' | 'warm' | 'sage';

export interface PaperCardProps {
  children: React.ReactNode;
  variant?: PaperCardVariant;
  padded?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

const CARD_VARIANT_STYLES: Record<PaperCardVariant, ViewStyle> = {
  surface: {
    backgroundColor: colors.bg.surface,
    borderColor: colors.border.subtle,
  },
  subtle: {
    backgroundColor: colors.bg.subtle,
    borderColor: colors.border.subtle,
  },
  warm: {
    backgroundColor: '#FFFBF5',
    borderColor: 'rgba(232, 131, 58, 0.28)',
  },
  sage: {
    backgroundColor: '#F7FCF9',
    borderColor: '#DCE9DF',
  },
};

const DARK_CARD_VARIANT_STYLES: Record<PaperCardVariant, ViewStyle> = {
  surface: {
    backgroundColor: obsidianPalette.surfaceTranslucent,
    borderColor: obsidianPalette.hairline,
  },
  subtle: {
    backgroundColor: obsidianPalette.surfaceSubtle,
    borderColor: obsidianPalette.hairline,
  },
  warm: {
    backgroundColor: 'rgba(255, 138, 76, 0.11)',
    borderColor: obsidianPalette.warmBorder,
  },
  sage: {
    backgroundColor: 'rgba(76, 224, 168, 0.10)',
    borderColor: obsidianPalette.pineBorder,
  },
};

export function PaperCard({
  children,
  variant = 'surface',
  padded = true,
  onPress,
  accessibilityLabel,
  style,
  testID,
}: PaperCardProps): React.JSX.Element {
  const { isWide } = useResponsiveLayout();
  const { palette, isDark, spacingProfile } = useAppTheme();
  const cardPadding = padded
    ? isWide
      ? spacingProfile.cardPaddingWide
      : spacingProfile.cardPadding
    : 0;

  const baseStyle: StyleProp<ViewStyle> = [
    styles.cardBase,
    variant !== 'subtle' && styles.cardShadow,
    isDark ? DARK_CARD_VARIANT_STYLES[variant] : CARD_VARIANT_STYLES[variant],
    isDark && Platform.OS === 'web'
      ? ({
          boxShadow: `0 12px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 ${palette.specularRim}`,
        } as unknown as ViewStyle)
      : null,
    { padding: cardPadding, marginBottom: spacingProfile.cardGap },
    style,
  ];

  const specularRimNode = isDark ? (
    <View
      pointerEvents="none"
      style={[
        styles.cardSpecularRim,
        { backgroundColor: palette.specularRim },
      ]}
    />
  ) : null;

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        testID={testID}
        style={({ pressed }) => [
          baseStyle,
          pressed && (isDark ? { borderColor: palette.pineBorder, opacity: 0.92 } : styles.cardPressed),
        ]}
      >
        {specularRimNode}
        {children}
      </Pressable>
    );
  }

  return (
    <View style={baseStyle} testID={testID}>
      {specularRimNode}
      {children}
    </View>
  );
}

// ---------------------------------------------------------------------------
// Buttons: PrimaryButton / SecondaryButton / GhostButton
// ---------------------------------------------------------------------------

export interface ActionButtonProps {
  label: string;
  onPress: () => void;
  icon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  disabled?: boolean;
  loading?: boolean;
  fullWidth?: boolean;
  pill?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

export function PrimaryButton({
  label,
  onPress,
  icon,
  trailingIcon,
  disabled = false,
  loading = false,
  fullWidth = true,
  pill = false,
  style,
  textStyle,
  accessibilityLabel,
  testID,
}: ActionButtonProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const isDisabled = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      aria-busy={loading}
      testID={testID}
      style={({ pressed }) => [
        styles.btnPrimary,
        isDark
          ? {
              backgroundColor: '#197355',
              borderWidth: 1,
              borderColor: palette.pineBorder,
            }
          : { backgroundColor: palette.pine },
        isDark && Platform.OS === 'web'
          ? ({
              boxShadow:
                '0 8px 22px rgba(76, 224, 168, 0.18), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
            } as unknown as ViewStyle)
          : null,
        fullWidth && styles.btnFullWidth,
        pill && styles.btnPill,
        pressed &&
          !isDisabled &&
          (isDark
            ? { backgroundColor: '#145E45', transform: [{ scale: 0.985 }] }
            : styles.btnPrimaryPressed),
        isDisabled && styles.btnDisabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color="#FFFFFF" />
      ) : (
        <>
          {icon}
          <Text style={[styles.btnPrimaryText, textStyle]}>{label}</Text>
          {trailingIcon}
        </>
      )}
    </Pressable>
  );
}

export function SecondaryButton({
  label,
  onPress,
  icon,
  trailingIcon,
  disabled = false,
  loading = false,
  fullWidth = true,
  pill = false,
  style,
  textStyle,
  accessibilityLabel,
  testID,
}: ActionButtonProps): React.JSX.Element {
  const { palette, isDark } = useAppTheme();
  const isDisabled = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      aria-busy={loading}
      testID={testID}
      style={({ pressed }) => [
        styles.btnSecondary,
        {
          backgroundColor: isDark ? palette.glassPillBg : palette.surface,
          borderColor: isDark ? palette.hairlineStrong : colors.border.subtle,
        },
        isDark && Platform.OS === 'web'
          ? ({
              backdropFilter: 'blur(18px) saturate(170%)',
              WebkitBackdropFilter: 'blur(18px) saturate(170%)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.16)',
            } as unknown as ViewStyle)
          : null,
        fullWidth && styles.btnFullWidth,
        pill && styles.btnPill,
        pressed && !isDisabled && { backgroundColor: palette.surfaceSubtle },
        isDisabled && styles.btnDisabled,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={palette.ink} />
      ) : (
        <>
          {icon}
          <Text style={[styles.btnSecondaryText, { color: palette.ink }, textStyle]}>
            {label}
          </Text>
          {trailingIcon}
        </>
      )}
    </Pressable>
  );
}

export type GhostButtonTone = 'warm' | 'sage' | 'neutral' | 'plain';

export interface GhostButtonProps {
  label: string;
  onPress: () => void;
  icon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
  tone?: GhostButtonTone;
  size?: 'sm' | 'md';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

const GHOST_TONE_BG: Record<GhostButtonTone, string> = {
  warm: dawnPalette.warmSoft,
  sage: dawnPalette.pineSoft,
  neutral: dawnPalette.surfaceSubtle,
  plain: 'transparent',
};

const GHOST_TONE_TEXT: Record<GhostButtonTone, string> = {
  warm: '#A64912',
  sage: dawnPalette.pine,
  neutral: dawnPalette.muted,
  plain: dawnPalette.muted,
};

const DARK_GHOST_TONE_BG: Record<GhostButtonTone, string> = {
  warm: obsidianPalette.warmSoft,
  sage: obsidianPalette.pineSoft,
  neutral: obsidianPalette.surfaceSubtle,
  plain: 'transparent',
};

const DARK_GHOST_TONE_BORDER: Record<GhostButtonTone, string> = {
  warm: obsidianPalette.warmBorder,
  sage: obsidianPalette.pineBorder,
  neutral: obsidianPalette.hairline,
  plain: 'transparent',
};

const DARK_GHOST_TONE_TEXT: Record<GhostButtonTone, string> = {
  warm: obsidianPalette.warm,
  sage: obsidianPalette.pine,
  neutral: obsidianPalette.ink,
  plain: obsidianPalette.muted,
};

export function GhostButton({
  label,
  onPress,
  icon,
  trailingIcon,
  tone = 'warm',
  size = 'sm',
  disabled = false,
  style,
  textStyle,
  accessibilityLabel,
  testID,
}: GhostButtonProps): React.JSX.Element {
  const { isDark } = useAppTheme();
  const bgColor = isDark ? DARK_GHOST_TONE_BG[tone] : GHOST_TONE_BG[tone];
  const textColor = isDark ? DARK_GHOST_TONE_TEXT[tone] : GHOST_TONE_TEXT[tone];

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={size === 'sm' ? resolveTouchHitSlop(36) : undefined}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      testID={testID}
      style={({ pressed }) => [
        styles.btnGhost,
        size === 'md' ? styles.btnGhostMd : styles.btnGhostSm,
        { backgroundColor: bgColor },
        isDark && tone !== 'plain'
          ? { borderWidth: 1, borderColor: DARK_GHOST_TONE_BORDER[tone] }
          : null,
        pressed && !disabled && styles.btnGhostPressed,
        disabled && styles.btnDisabled,
        style,
      ]}
    >
      {icon}
      <Text
        style={[
          styles.btnGhostText,
          size === 'md' && styles.btnGhostTextMd,
          { color: textColor },
          textStyle,
        ]}
      >
        {label}
      </Text>
      {trailingIcon}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Badge & MasteryBadge
// ---------------------------------------------------------------------------

export type BadgeTone = 'warm' | 'sage' | 'neutral' | 'warn' | 'danger';

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  icon?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

interface BadgeColorSet {
  readonly bg: string;
  readonly text: string;
  readonly border?: string;
}

const BADGE_PALETTE: Record<BadgeTone, BadgeColorSet> = {
  warm: { bg: dawnPalette.warmSoft, text: '#A64912' },
  sage: { bg: dawnPalette.pineSoft, text: dawnPalette.pine },
  neutral: { bg: dawnPalette.surfaceSubtle, text: dawnPalette.muted },
  warn: { bg: colors.status.warningSoft, text: '#8F5110' },
  danger: { bg: colors.status.dangerSoft, text: colors.status.danger },
};

const DARK_BADGE_PALETTE: Record<BadgeTone, BadgeColorSet> = {
  warm: {
    bg: obsidianPalette.warmSoft,
    text: obsidianPalette.warm,
    border: obsidianPalette.warmBorder,
  },
  sage: {
    bg: obsidianPalette.pineSoft,
    text: obsidianPalette.pine,
    border: obsidianPalette.pineBorder,
  },
  neutral: {
    bg: 'rgba(255, 255, 255, 0.08)',
    text: obsidianPalette.muted,
    border: obsidianPalette.hairline,
  },
  warn: {
    bg: 'rgba(255, 184, 77, 0.16)',
    text: '#FFC266',
    border: 'rgba(255, 184, 77, 0.34)',
  },
  danger: {
    bg: 'rgba(248, 113, 113, 0.16)',
    text: '#FF8A80',
    border: 'rgba(248, 113, 113, 0.34)',
  },
};

export function Badge({
  label,
  tone = 'warm',
  icon,
  style,
  textStyle,
}: BadgeProps): React.JSX.Element {
  const { isDark } = useAppTheme();
  const badgeColors = isDark ? DARK_BADGE_PALETTE[tone] : BADGE_PALETTE[tone];
  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: badgeColors.bg },
        badgeColors.border
          ? { borderWidth: StyleSheet.hairlineWidth, borderColor: badgeColors.border }
          : null,
        style,
      ]}
    >
      {icon}
      <Text style={[styles.badgeText, { color: badgeColors.text }, textStyle]}>
        {label}
      </Text>
    </View>
  );
}

interface MasteryVisualMeta {
  readonly label: string;
  readonly bg: string;
  readonly text: string;
  readonly dot: string;
  readonly border?: string;
}

const MASTERY_VISUAL_MAP: Record<MasteryLevel, MasteryVisualMeta> = {
  new: {
    label: '未学',
    bg: dawnPalette.surfaceSubtle,
    text: dawnPalette.muted,
    dot: dawnPalette.subtle,
  },
  learning: {
    label: '学习中',
    bg: dawnPalette.warmSoft,
    text: '#A64912',
    dot: dawnPalette.warm,
  },
  review: {
    label: '待复习',
    bg: colors.status.warningSoft,
    text: '#8F5110',
    dot: colors.status.warning,
  },
  mastered: {
    label: '已内化',
    bg: dawnPalette.pineSoft,
    text: dawnPalette.pine,
    dot: colors.brand.accent,
  },
};

const DARK_MASTERY_VISUAL_MAP: Record<MasteryLevel, MasteryVisualMeta> = {
  new: {
    label: '未学',
    bg: 'rgba(255, 255, 255, 0.08)',
    text: obsidianPalette.muted,
    dot: obsidianPalette.subtle,
    border: obsidianPalette.hairline,
  },
  learning: {
    label: '学习中',
    bg: obsidianPalette.warmSoft,
    text: obsidianPalette.warm,
    dot: obsidianPalette.warm,
    border: obsidianPalette.warmBorder,
  },
  review: {
    label: '待复习',
    bg: 'rgba(255, 184, 77, 0.16)',
    text: '#FFC266',
    dot: '#FFC266',
    border: 'rgba(255, 184, 77, 0.34)',
  },
  mastered: {
    label: '已内化',
    bg: obsidianPalette.pineSoft,
    text: obsidianPalette.pine,
    dot: obsidianPalette.pine,
    border: obsidianPalette.pineBorder,
  },
};

export interface MasteryBadgeProps {
  mastery: MasteryLevel;
  style?: StyleProp<ViewStyle>;
}

export function MasteryBadge({
  mastery,
  style,
}: MasteryBadgeProps): React.JSX.Element {
  const { isDark } = useAppTheme();
  const meta = isDark ? DARK_MASTERY_VISUAL_MAP[mastery] : MASTERY_VISUAL_MAP[mastery];
  return (
    <View
      style={[
        styles.masteryPill,
        { backgroundColor: meta.bg },
        meta.border ? { borderWidth: StyleSheet.hairlineWidth, borderColor: meta.border } : null,
        style,
      ]}
    >
      <View style={[styles.masteryDot, { backgroundColor: meta.dot }]} />
      <Text style={[styles.masteryText, { color: meta.text }]}>{meta.label}</Text>
    </View>
  );
}

// ---------------------------------------------------------------------------
// ToastBanner
// ---------------------------------------------------------------------------

export interface ToastBannerProps {
  message: string | null;
  visible?: boolean;
  position?: 'bottom' | 'top';
  offset?: number;
  /** 显式覆盖减少动态效果模式；默认自动监听系统设置 */
  reduceMotion?: boolean;
  style?: StyleProp<ViewStyle>;
}

const TOAST_GAP_ABOVE_TAB_BAR = 12;

export function ToastBanner({
  message,
  visible,
  position = 'bottom',
  offset = 24,
  reduceMotion,
  style,
}: ToastBannerProps): React.JSX.Element | null {
  const isShown = (visible ?? Boolean(message)) && Boolean(message);
  const { width, isWide, isCompact } = useResponsiveLayout();
  const { palette, isDark } = useAppTheme();
  const safeInsets = useContext(SafeAreaInsetsContext) ?? {
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  };
  const effectiveReduceMotion = useReduceMotion(reduceMotion);

  // Keep the last message mounted until the exit animation finishes.
  const [lastMessage, setLastMessage] = useState(message);
  const displayMessage = isShown ? message : lastMessage;
  const hasMessage = Boolean(displayMessage);
  const safeTopClearance = isWide
    ? safeInsets.top + 176
    : safeInsets.top + (isCompact ? 56 : 52);
  const safeBottomClearance = isWide
    ? Math.max(safeInsets.bottom, 12) + 20
    : Math.max(safeInsets.bottom, 10) + MOBILE_TAB_BAR_HEIGHT + TOAST_GAP_ABOVE_TAB_BAR;

  const resolvedPosition: 'bottom' | 'top' =
    position === 'top' ? 'top' : 'bottom';
  const resolvedOffset =
    resolvedPosition === 'top'
      ? Math.max(offset, safeTopClearance)
      : Math.max(offset, safeBottomClearance);

  const hiddenShift = resolvedPosition === 'bottom' ? 10 : -10;
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(
    new Animated.Value(effectiveReduceMotion ? 0 : hiddenShift),
  ).current;
  const useNativeDriver = Platform.OS !== 'web';

  useEffect(() => {
    if (isShown) setLastMessage(message);
  }, [isShown, message]);

  useEffect(() => {
    if (!hasMessage) return;
    const duration = effectiveReduceMotion ? 90 : isShown ? 190 : 145;
    if (effectiveReduceMotion) translateY.setValue(0);
    const animation = Animated.parallel([
      Animated.timing(opacity, {
        toValue: isShown ? 1 : 0,
        duration,
        easing: Easing.out(Easing.quad),
        useNativeDriver,
      }),
      Animated.timing(translateY, {
        toValue: effectiveReduceMotion || isShown ? 0 : hiddenShift,
        duration,
        easing: isShown ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
        useNativeDriver,
      }),
    ]);
    animation.start(({ finished }) => {
      if (finished && !isShown) setLastMessage(null);
    });
    return () => animation.stop();
  }, [effectiveReduceMotion, hasMessage, hiddenShift, isShown, opacity, translateY, useNativeDriver]);

  if (!displayMessage) return null;

  const horizontalMargin = isCompact ? 12 : 16;
  const maxPillWidth = Math.min(480, Math.max(220, width - horizontalMargin * 2));

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.toastAnchor,
        { left: horizontalMargin, right: horizontalMargin },
        resolvedPosition === 'bottom'
          ? { bottom: resolvedOffset }
          : { top: resolvedOffset },
        style,
      ]}
    >
      <Animated.View
        pointerEvents="none"
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          styles.toastPill,
          isDark
            ? {
                backgroundColor: palette.surfaceElevated,
                borderColor: palette.hairlineStrong,
              }
            : null,
          isDark && Platform.OS === 'web'
            ? ({
                backdropFilter: 'blur(20px) saturate(180%)',
                WebkitBackdropFilter: 'blur(20px) saturate(180%)',
                boxShadow:
                  '0 12px 32px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.20)',
              } as unknown as ViewStyle)
            : null,
          {
            maxWidth: maxPillWidth,
            opacity,
            transform: [{ translateY }],
          },
        ]}
      >
        <Text style={[styles.toastText, isDark && { color: palette.ink }]}>{displayMessage}</Text>
      </Animated.View>
    </View>
  );
}

// ---------------------------------------------------------------------------
// SheetModal
// ---------------------------------------------------------------------------

export interface SheetModalProps {
  visible: boolean;
  /** 高频操作的弹层仅淡入，按钮从第一帧开始保持在最终位置。 */
  entrance?: 'slide' | 'fade';
  onClose: () => void;
  title?: string;
  subtitle?: string;
  /** 可选自定义顶栏左侧内容（如一体化双段切换胶囊），自动与右侧关闭圆钮居中对齐 */
  headerContent?: React.ReactNode;
  toolbar?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxHeightRatio?: number;
  /** Keep the toolbar in place when filtering reduces the results. */
  keepHeightOnFilter?: boolean;
  nightMode?: boolean;
  scrollRef?: React.Ref<React.ComponentRef<typeof ScrollView>>;
  testID?: string;
}

export function SheetModal(props: SheetModalProps): React.JSX.Element | null {
  if (!props.visible) return null;
  return <SheetModalContent {...props} />;
}

function SheetModalContent({
  visible,
  entrance = 'slide',
  onClose,
  title,
  subtitle,
  headerContent,
  toolbar,
  children,
  footer,
  maxHeightRatio = 0.85,
  keepHeightOnFilter = false,
  nightMode,
  scrollRef,
  testID,
}: SheetModalProps): React.JSX.Element {
  const insets = useContext(SafeAreaInsetsContext);
  const bottom = insets?.bottom ?? 0;
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { isWide, height } = useResponsiveLayout();
  const { isDark: globalDark } = useAppTheme();
  const effectiveNightMode = nightMode ?? globalDark;
  const reduceMotion = useReduceMotion();
  const useFramedWebMobile =
    Platform.OS === 'web' && windowWidth > MOBILE_WEB_FRAME_BREAKPOINT;
  const framedScale = useFramedWebMobile
    ? resolveFramedWebMobileScale(windowWidth, windowHeight)
    : 1;
  const { visibleHeight, onLayout: measureViewport, keyboardPadding } = useModalViewport(height, useFramedWebMobile);
  const { short, topGap, bottomGap, maxHeight: maxPanelHeight } = sheetMetrics(
    visibleHeight, maxHeightRatio, isWide, insets?.top ?? 0, bottom,
  );
  // Keep the search input in the same tree when the IME opens, so it retains focus.
  const scrollToolbar = !isWide || (Platform.OS === 'web' && typeof window !== 'undefined' ? window.innerHeight : height) < 530;
  const scrollFooter = short && (Boolean(toolbar) || maxPanelHeight < 340);
  const toolbarNode = toolbar ? <View style={[styles.sheetToolbar, styles.sheetLayerAbove]}>{toolbar}</View> : null;
  const footerNode = footer ? <View style={[styles.sheetFooter, styles.sheetLayerAbove]}>{footer}</View> : null;
  const [retainedHeight, setRetainedHeight] = useState(0);
  const scrollSize = useRef({ viewport: 0, content: 0 });
  const [canScroll, setCanScroll] = useState(false);
  const measureScroll = (key: 'viewport' | 'content', value: number) => {
    const size = scrollSize.current;
    size[key] = value;
    setCanScroll(size.viewport > 0 && size.content > size.viewport + 1);
  };
  useEffect(() => {
    if (!visible || !keepHeightOnFilter) setRetainedHeight(0);
  }, [visible, keepHeightOnFilter]);
  const useNativeDriver = Platform.OS !== 'web';
  const isWeb = Platform.OS === 'web';
  const fadeOnly = entrance === 'fade';
  const startOffsetY = fadeOnly ? 0 : isWide ? 14 : 56;

  const [backdropOpacity] = useState(() => new Animated.Value(fadeOnly ? 0.65 : 0));
  const [panelTranslateY] = useState(() => new Animated.Value(startOffsetY));
  const [webEntered, setWebEntered] = useState(() => !isWeb || reduceMotion);

  useEffect(() => {
    if (isWeb) {
      if (!visible || reduceMotion) {
        setWebEntered(reduceMotion && visible);
        return;
      }
      setWebEntered(false);
      let rafInner = 0;
      const rafOuter = requestAnimationFrame(() => {
        rafInner = requestAnimationFrame(() => {
          setWebEntered(true);
        });
      });
      return () => {
        cancelAnimationFrame(rafOuter);
        if (rafInner) cancelAnimationFrame(rafInner);
      };
    }
    backdropOpacity.stopAnimation();
    panelTranslateY.stopAnimation();
    if (!visible) {
      backdropOpacity.setValue(0);
      panelTranslateY.setValue(reduceMotion ? 0 : startOffsetY);
      return;
    }
    if (reduceMotion) {
      backdropOpacity.setValue(1);
      panelTranslateY.setValue(0);
      return;
    }
    backdropOpacity.setValue(fadeOnly ? 0.65 : 0);
    panelTranslateY.setValue(startOffsetY);
    const fade = Animated.timing(backdropOpacity, {
      toValue: 1,
      duration: fadeOnly ? 110 : 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver,
    });
    const animation = fadeOnly ? fade : Animated.parallel([
      fade,
      Animated.spring(panelTranslateY, {
        toValue: 0,
        damping: 28,
        stiffness: 360,
        mass: 0.72,
        useNativeDriver,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [backdropOpacity, fadeOnly, isWeb, panelTranslateY, reduceMotion, startOffsetY, useNativeDriver, visible]);

  const sheetPalette = effectiveNightMode ? obsidianPalette : dawnPalette;

  const sheetContent = (
    <Animated.View
      onLayout={measureViewport}
      style={[
        styles.sheetBackdrop,
        effectiveNightMode && styles.sheetBackdropDark,
        isWide ? styles.sheetBackdropWide : styles.sheetBackdropNarrow,
        {
          paddingTop: topGap,
          paddingBottom: bottomGap,
          paddingLeft: Math.max(isWide ? 24 : 0, insets?.left ?? 0),
          paddingRight: Math.max(isWide ? 24 : 0, insets?.right ?? 0),
        },
        isWeb
          ? ({
              opacity: webEntered ? 1 : fadeOnly ? 0.65 : 0,
              transition: reduceMotion
                ? 'none'
                : fadeOnly ? 'opacity 110ms ease-out' : 'opacity 180ms cubic-bezier(0.22, 1, 0.36, 1)',
            } as unknown as ViewStyle)
          : { opacity: backdropOpacity },
      ]}
      testID={testID}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onClose}
        accessible={false}
      />
      <Animated.View
        onLayout={keepHeightOnFilter && visible ? ({ nativeEvent }) => {
          const measured = nativeEvent.layout.height;
          setRetainedHeight((previous) => Math.max(previous, measured));
        } : undefined}
        style={[
          styles.sheetPanel,
          isWide ? styles.sheetPanelWide : styles.sheetPanelNarrow,
          keepHeightOnFilter && { minHeight: Math.min(retainedHeight, maxPanelHeight) },
          { paddingHorizontal: isWide ? 24 : windowWidth < 360 || short ? 14 : 20 },
          short && { paddingTop: 8, paddingBottom: 10 },
          !isWide && bottom > 0 && { paddingBottom: Math.max(short ? 10 : 20, bottom + 8) },
          Platform.OS === 'ios'
            ? { backgroundColor: 'transparent' }
            : isWeb
              ? effectiveNightMode
                ? { backgroundColor: 'rgba(18, 22, 30, 0.90)' }
                : { backgroundColor: 'rgba(252, 250, 246, 0.92)' }
              : effectiveNightMode
                ? { backgroundColor: 'rgba(18, 22, 30, 0.96)' }
                : { backgroundColor: 'rgba(252, 250, 246, 0.96)' },
          {
            borderColor: effectiveNightMode
              ? sheetPalette.hairlineStrong
              : 'rgba(24, 52, 40, 0.11)',
          },
          Platform.OS === 'web'
            ? ({
                boxShadow: effectiveNightMode
                  ? `0 24px 64px rgba(0, 0, 0, 0.65), inset 0 1px 0 ${sheetPalette.specularRim}`
                  : `0 16px 48px rgba(24, 36, 30, 0.14), inset 0 1px 0 ${sheetPalette.specularRim}`,
              } as unknown as ViewStyle)
            : null,
          {
            maxHeight: maxPanelHeight,
            ...(isWeb
              ? ({
                  transform: [
                    { translateY: webEntered ? 0 : startOffsetY },
                    { scale: webEntered || !isWide || fadeOnly ? 1 : 0.975 },
                  ],
                  transition: reduceMotion
                    ? 'none'
                    : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
                } as unknown as ViewStyle)
              : {
                  transform: [
                    { translateY: panelTranslateY },
                    { scale: isWide && !fadeOnly ? backdropOpacity.interpolate({ inputRange: [0, 1], outputRange: [0.975, 1] }) : 1 },
                  ],
                }),
          },
        ]}
      >
        <FrostedGlassBackdrop
          variant={effectiveNightMode ? 'dark' : 'paper'}
          kind="drawer"
          borderRadius={isWide ? 24 : undefined}
          borderTopLeftRadius={!isWide ? 28 : undefined}
          borderTopRightRadius={!isWide ? 28 : undefined}
        />
        <View
          pointerEvents="none"
          style={[
            styles.sheetSpecularRim,
            { backgroundColor: sheetPalette.specularRim },
          ]}
        />
        {!isWide && !short ? (
          <View
            style={[
              styles.sheetHandle,
              styles.sheetLayerAbove,
              effectiveNightMode && { backgroundColor: sheetPalette.hairlineStrong },
            ]}
          />
        ) : null}
        {headerContent || title ? (
          <View
            style={[
              styles.sheetHeaderRow,
              short && { marginBottom: 6 },
              (!subtitle || Boolean(headerContent)) && { alignItems: 'center' },
              Boolean(headerContent) && { gap: 8 },
              styles.sheetLayerAbove,
            ]}
          >
            {headerContent ? (
              <View style={styles.sheetHeaderCustomSlot}>{headerContent}</View>
            ) : (
              <View style={styles.sheetHeaderCopy}>
                <Text
                  numberOfLines={short ? 1 : 2}
                  style={[styles.sheetTitle, { color: sheetPalette.ink }]}
                  accessibilityRole="header"
                >
                  {title}
                </Text>
                {subtitle ? (
                  <Text
                    style={[
                      styles.sheetSubtitle,
                      { color: effectiveNightMode ? sheetPalette.muted : sheetPalette.subtle },
                    ]}
                  >
                    {subtitle}
                  </Text>
                ) : null}
              </View>
            )}
            <Pressable
              onPress={onClose}
              hitSlop={resolveTouchHitSlop(36)}
              accessibilityRole="button"
              accessibilityLabel="关闭弹窗"
              style={({ pressed }) => [
                styles.sheetCloseCircle,
                {
                  backgroundColor: effectiveNightMode
                    ? 'rgba(255, 255, 255, 0.10)'
                    : 'rgba(24, 36, 30, 0.06)',
                  borderColor: effectiveNightMode
                    ? sheetPalette.hairline
                    : 'rgba(24, 52, 40, 0.08)',
                },
                pressed && { opacity: 0.72 },
                pressed && !reduceMotion && { transform: [{ scale: 0.94 }] },
              ]}
            >
              <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
                <Path
                  d="M18 6 6 18M6 6l12 12"
                  stroke={effectiveNightMode ? sheetPalette.ink : '#3D4742'}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                />
              </Svg>
            </Pressable>
          </View>
        ) : null}
        {!scrollToolbar && toolbarNode}
        <ScrollView
          ref={scrollRef}
          tabIndex={isWeb && canScroll ? 0 : undefined}
          onLayout={isWeb ? e => measureScroll('viewport', e.nativeEvent.layout.height) : undefined}
          onContentSizeChange={isWeb ? (_, h) => measureScroll('content', h) : undefined}
          showsVerticalScrollIndicator={short || !isWide}
          keyboardShouldPersistTaps="handled"
          style={[styles.sheetLayerAbove, styles.sheetScroll]}
          contentContainerStyle={styles.sheetScrollContent}
        >
          {scrollToolbar && toolbarNode}
          {children}
          {scrollFooter && footerNode}
        </ScrollView>
        {!scrollFooter && footerNode}
      </Animated.View>
    </Animated.View>
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={onClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'web' ? undefined : 'padding'}
        style={[styles.modalFlex, keyboardPadding]}
      >
        {useFramedWebMobile ? (
          <View style={styles.webSheetViewportOuter}>
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={onClose}
              accessible={false}
            />
            <View
              style={[
                styles.webSheetPhoneClip,
                {
                  width: MOBILE_WEB_FRAME_WIDTH,
                  height: MOBILE_WEB_FRAME_MAX_HEIGHT,
                  borderRadius: activePhonePreviewSpec.cutout === 'punch_hole' ? 36 : 38,
                  transform: [{ scale: framedScale }],
                },
              ]}
            >
              {sheetContent}
            </View>
          </View>
        ) : (
          sheetContent
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  shellRoot: {
    flex: 1,
    backgroundColor: colors.bg.canvas,
  },
  scrollFlex: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  footerWrap: {
    backgroundColor: colors.bg.canvas,
  },
  twoColStacked: {
    flexDirection: 'column',
  },
  twoColWide: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  colBase: {
    minWidth: 0,
  },
  pageHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    marginTop: 4,
    marginBottom: 16,
  },
  pageHeaderWide: {
    alignItems: 'center',
    marginBottom: 24,
  },
  pageHeaderCopy: {
    flex: 1,
    minWidth: 0,
  },
  pageHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  eyebrow: {
    fontSize: 12,
    letterSpacing: 0.6,
    color: colors.text.secondary,
    fontWeight: '500',
    marginBottom: 2,
  },
  pageTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  pageTitle: {
    fontSize: 25,
    fontWeight: '700',
    color: colors.text.primary,
    lineHeight: 33,
    letterSpacing: 0.2,
  },
  pageTitleWide: {
    fontSize: 30,
    lineHeight: 38,
  },
  pageTitleAccessory: {
    marginLeft: 8,
  },
  pageSubtitle: {
    fontSize: 13,
    color: colors.text.secondary,
    marginTop: 4,
    lineHeight: 19,
  },
  pageSubtitleWide: {
    fontSize: 14,
    lineHeight: 20,
  },
  subpageBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
    paddingBottom: 12,
  },
  subpageBarWide: {
    marginBottom: 8,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    flexShrink: 0,
  },
  iconBtnPressed: {
    backgroundColor: colors.bg.subtle,
  },
  subpageTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '600',
    color: colors.text.primary,
    textAlign: 'center',
  },
  subpageTitleWide: {
    fontSize: 21,
  },
  subpageRight: {
    minWidth: 44,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
  subpagePlaceholder: {
    width: 44,
    height: 44,
  },
  cardBase: {
    position: 'relative',
    borderWidth: 1,
    borderRadius: radius.cardLarge,
    marginBottom: spacing.cardGap,
  },
  cardSpecularRim: {
    position: 'absolute',
    top: 0,
    left: 20,
    right: 20,
    height: 1,
    opacity: 0.85,
    zIndex: 2,
  },
  cardShadow: {
    shadowColor: elevation.card.shadowColor,
    shadowOpacity: elevation.card.shadowOpacity,
    shadowRadius: elevation.card.shadowRadius,
    shadowOffset: { width: 0, height: elevation.card.shadowOffsetY },
    elevation: elevation.card.elevation,
  },
  cardPressed: {
    borderColor: '#D9B694',
    opacity: 0.96,
  },
  btnPrimary: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: radius.control,
    backgroundColor: dawnPalette.pine,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btnPrimaryPressed: {
    backgroundColor: dawnPalette.pineDark,
    transform: [{ scale: 0.985 }],
  },
  btnPrimaryText: {
    color: '#FFFFFF',
    flexShrink: 1,
    textAlign:'center',
    fontSize: 15,
    fontWeight: '600',
  },
  btnSecondary: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: radius.control,
    backgroundColor: colors.bg.surface,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  btnSecondaryPressed: {
    backgroundColor: colors.bg.subtle,
  },
  btnSecondaryText: {
    flexShrink: 1,
    textAlign: 'center',
    color: colors.text.primary,
    fontSize: 14,
    fontWeight: '500',
  },
  btnFullWidth: {
    width: '100%',
  },
  btnPill: {
    borderRadius: radius.pill,
  },
  btnDisabled: {
    opacity: 0.55,
  },
  btnGhost: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: 12,
  },
  btnGhostSm: {
    minHeight: 36,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  btnGhostMd: {
    minHeight: 44,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  btnGhostPressed: {
    opacity: 0.82,
  },
  btnGhostText: {
    fontSize: 12.5,
    fontWeight: '500',
  },
  btnGhostTextMd: {
    fontSize: 13.5,
    fontWeight: '600',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  badgeText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  masteryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  masteryDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  masteryText: {
    fontSize: 12,
    fontWeight: '500',
    lineHeight: 16,
  },
  toastAnchor: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 100,
  },
  toastPill: {
    maxWidth: 320,
    backgroundColor: 'rgba(26, 33, 30, 0.94)',
    borderWidth: 0.75,
    borderColor: 'rgba(251, 248, 243, 0.14)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    ...(Platform.OS === 'web'
      ? ({ boxShadow: '0 10px 24px rgba(20, 26, 23, 0.22)' } as Record<
          string,
          unknown
        >)
      : {
          shadowColor: '#1A211E',
          shadowOpacity: 0.2,
          shadowRadius: 14,
          shadowOffset: { width: 0, height: 6 },
          elevation: 6,
        }),
  },
  toastText: {
    color: '#FAF8F4',
    fontSize: 12,
    fontWeight: '500',
    textAlign: 'center',
    lineHeight: 17,
  },
  modalFlex: {
    flex: 1,
  },
  webSheetViewportOuter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webSheetPhoneClip: {
    width: MOBILE_WEB_FRAME_WIDTH,
    height: MOBILE_WEB_FRAME_MAX_HEIGHT,
    borderRadius: 38,
    overflow: 'hidden',
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: Platform.OS === 'android' ? 'rgba(14, 20, 17, 0.42)' : 'rgba(18, 22, 19, 0.34)',
  },
  sheetBackdropDark: {
    backgroundColor: Platform.OS === 'android' ? 'rgba(4, 6, 10, 0.70)' : 'rgba(4, 6, 10, 0.62)',
  },
  sheetSpecularRim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    opacity: 0.92,
    zIndex: 2,
  },
  sheetBackdropNarrow: {
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheetBackdropWide: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  sheetPanel: {
    position: 'relative',
    flexShrink: 1,
    overflow: 'hidden',
    borderWidth: 1,
    backgroundColor: colors.bg.surface,
    shadowColor: '#24211E',
    shadowOpacity: 0.16,
    shadowRadius: 28,
    shadowOffset: { width: 0, height: -8 },
    elevation: 10,
  },
  sheetLayerAbove: {
    zIndex: 1,
  },
  sheetPanelNarrow: {
    width: '100%',
    ...(previewPhone ? { maxWidth: MOBILE_WEB_FRAME_WIDTH } : null),
    alignSelf: 'center',
    backgroundColor: Platform.OS === 'android' ? '#FCFBF8' : 'rgba(252, 251, 248, 0.98)',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
  },
  sheetPanelWide: {
    width: '100%',
    maxWidth: 520,
    borderRadius: 24,
    padding: 24,
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.border.subtle,
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 12,
  },
  sheetHeaderCopy: {
    flex: 1,
    minWidth: 0,
  },
  sheetHeaderCustomSlot: {
    flex: 1,
    minWidth: 0,
  },
  sheetCloseCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(24, 52, 40, 0.08)',
    backgroundColor: 'rgba(0, 0, 0, 0.05)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  sheetTitle: {
    fontFamily: Platform.OS === 'web' ? 'serif' : undefined,
    fontSize: 17,
    fontWeight: '700',
    color: dawnPalette.ink,
    lineHeight: 24,
  },
  sheetSubtitle: {
    fontSize: 12,
    color: dawnPalette.subtle,
    marginTop: 4,
    lineHeight: 18,
  },
  sheetScroll: {
    minHeight: 0,
    flexShrink: 1,
  },
  sheetScrollContent: {
    paddingBottom: 4,
  },
  sheetToolbar: {
    marginBottom: 12,
  },
  sheetFooter: {
    marginTop: 16,
  },
});
