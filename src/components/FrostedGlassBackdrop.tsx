import React, { createContext, useContext, useMemo } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { BlurTargetView, BlurView, type BlurTint } from 'expo-blur';
import {
  FROSTED_GLASS_GRAIN_DATA_URI,
  FROSTED_GLASS_THEMES,
  getWebFrostedSurfaceCss,
  type FrostedSurfaceKind,
} from './reader/frostedGlass';
import {
  getCinemaGlassStyle,
  resolveCinemaNativeBlurPolicy,
  type CinemaGlassKind,
} from './video/videoFrostedTheme';

export type FrostedBlurTargetRef = React.RefObject<React.ComponentRef<typeof View> | null>;

export const FrostedBlurTargetContext = createContext<FrostedBlurTargetRef | null>(null);

export function useFrostedBlurTarget(): FrostedBlurTargetRef | null {
  return useContext(FrostedBlurTargetContext);
}

export interface FrostedBlurTargetProps {
  targetRef: FrostedBlurTargetRef;
  /** Android 90° 旋转伪横屏下设为 true，跳过 BlurTargetView 避免离屏采样被竖屏宽度截断 */
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * 在 Android 上使用 expo-blur 的 BlurTargetView 包裹底层画面（视频/漫画/小说/页面），
 * 使同级浮层内的 FrostedGlassBackdrop 能触发硬件级实时高斯模糊（Dimezis BlurView / RenderEffect）。
 * iOS、Web 或 Android 90° 旋转伪横屏下退化为普通容器以保持零额外开销且避免截断断层。
 */
export function FrostedBlurTarget({
  targetRef,
  disabled = false,
  style,
  children,
}: FrostedBlurTargetProps): React.JSX.Element {
  if (Platform.OS === 'android' && !disabled) {
    return (
      <BlurTargetView ref={targetRef} style={style}>
        {children}
      </BlurTargetView>
    );
  }
  return <View style={style}>{children}</View>;
}

export type FrostedBackdropVariant = 'paper' | 'gray' | 'dark' | 'cinema';
export type FrostedBackdropKind = FrostedSurfaceKind | CinemaGlassKind;

export interface FrostedGlassBackdropProps {
  variant: FrostedBackdropVariant;
  kind?: FrostedBackdropKind;
  /** 覆盖默认磨砂染色层（例如小说阅读器自定义纸色派生色） */
  tintColor?: string;
  /** 覆盖默认圆角（Android BlurView 依赖显式圆角裁剪实时模糊边界） */
  borderRadius?: number;
  borderTopLeftRadius?: number;
  borderTopRightRadius?: number;
  borderBottomLeftRadius?: number;
  borderBottomRightRadius?: number;
  /** 显式指定 Android BlurTarget ref；未传时自动读取最近一层 FrostedBlurTargetContext */
  blurTarget?: FrostedBlurTargetRef | null;
  /** 自定义模糊强度（1-100） */
  intensity?: number;
  /**
   * 为 true 时表示外层容器已在 Web 端应用 getFrostedSurfaceStyle / getCinemaGlassStyle，
   * 本组件仅负责在 Android / iOS 原生端渲染真实高斯模糊，避免 Web 端双重叠加。
   */
  webStyleHandled?: boolean;
  /** 是否处于 90° 旋转伪横屏容器中（Android 端自动关闭会截断画布的 Dimezis BlurView，改用均匀通透烟玻） */
  rotated?: boolean;
  /** 是否在顶部叠加 1px 镜面高光线（默认 true） */
  specularRim?: boolean;
}

function isDeepSurface(kind: FrostedBackdropKind): boolean {
  return kind === 'drawer' || kind === 'sideDrawer' || kind === 'pane';
}

function isCompactSurface(kind: FrostedBackdropKind): boolean {
  return kind === 'pill' || kind === 'orb' || kind === 'corner';
}

function resolveDefaultIntensity(kind: FrostedBackdropKind, variant?: FrostedBackdropVariant): number {
  if (variant === 'cinema') {
    if (isDeepSurface(kind)) return 60;
    if (isCompactSurface(kind)) return 44;
    return 48;
  }
  if (isDeepSurface(kind)) return 80;
  if (isCompactSurface(kind)) return 64;
  return 72;
}

function resolveBlurReductionFactor(kind: FrostedBackdropKind): number {
  if (isDeepSurface(kind)) return 2.3;
  if (isCompactSurface(kind)) return 2.7;
  return 2.5;
}

function resolveTintScrim(
  variant: FrostedBackdropVariant,
  kind: FrostedBackdropKind,
  hasLiveBlur: boolean,
  tintColor?: string,
): string {
  if (!hasLiveBlur) {
    // 影院浮层在无实时硬件模糊（含 Android 90° 旋转伪横屏 / 紧凑浮钮）时，
    // 使用按面板层级精细区分的均匀通透深烟玻 + 1px 顶部高光线，避免整条控制栏发黑或出现硬切截断。
    if (variant === 'paper') return 'rgba(252, 250, 245, 0.96)';
    if (variant === 'gray') return 'rgba(38, 44, 52, 0.96)';
    if (variant === 'cinema') {
      return resolveCinemaNativeBlurPolicy({
        platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
        kind: mapToCinemaKind(kind),
        rotated: false,
      }).fallbackScrimColor;
    }
    return 'rgba(19, 25, 31, 0.96)';
  }

  if (tintColor) return tintColor;

  if (variant === 'paper') {
    if (isDeepSurface(kind)) return 'rgba(253, 251, 247, 0.56)';
    if (isCompactSurface(kind)) return 'rgba(253, 251, 247, 0.46)';
    return 'rgba(253, 251, 247, 0.52)';
  }
  if (variant === 'gray') {
    if (isDeepSurface(kind)) return 'rgba(38, 44, 52, 0.54)';
    if (isCompactSurface(kind)) return 'rgba(38, 44, 52, 0.44)';
    return 'rgba(38, 44, 52, 0.50)';
  }
  if (variant === 'cinema') {
    if (isDeepSurface(kind)) return 'rgba(14, 20, 26, 0.50)';
    if (isCompactSurface(kind)) return 'rgba(16, 23, 30, 0.28)';
    return 'rgba(16, 23, 30, 0.36)';
  }
  if (isDeepSurface(kind)) return 'rgba(18, 24, 30, 0.56)';
  if (isCompactSurface(kind)) return 'rgba(18, 24, 30, 0.46)';
  return 'rgba(18, 24, 30, 0.52)';
}

function resolveNativeTint(variant: FrostedBackdropVariant): BlurTint {
  if (Platform.OS === 'ios') {
    return variant === 'paper' ? 'systemChromeMaterialLight' : 'systemChromeMaterialDark';
  }
  return variant === 'paper' ? 'light' : 'dark';
}

function resolveSpecularColor(variant: FrostedBackdropVariant): string {
  return variant === 'paper' ? 'rgba(255, 255, 255, 0.78)' : 'rgba(255, 255, 255, 0.22)';
}

function mapToFrostedKind(kind: FrostedBackdropKind): FrostedSurfaceKind {
  if (kind === 'dock') return 'bottom';
  if (kind === 'pane') return 'sideDrawer';
  if (kind === 'orb') return 'pill';
  return kind;
}

function mapToCinemaKind(kind: FrostedBackdropKind): CinemaGlassKind {
  if (kind === 'bottom') return 'dock';
  if (kind === 'drawer' || kind === 'sideDrawer') return 'pane';
  if (kind === 'corner') return 'pill';
  return kind;
}

/**
 * 跨平台真实磨砂玻璃背景层（置于 `position: 'relative', overflow: 'hidden'` 容器内首子节点）：
 * - Web: 4 层高饱和 `backdrop-filter: blur(28px-38px) saturate(200%)` + 镜面高光 + 微颗粒；
 * - iOS: 原生 `UIVisualEffectView` (`expo-blur`) + 暖白/暗夜柔光染色；
 * - Android: 当存在 `FrostedBlurTarget` 时启用 Dimezis `BlurView` 实时高斯模糊（API 31+ 硬件 RenderEffect）；
 *   无同窗口目标时自动回退至 96% 高不透明度磨砂纸面，杜绝透明无模糊导致底层文字清晰穿透。
 */
export function FrostedGlassBackdrop({
  variant,
  kind = 'drawer',
  tintColor,
  borderRadius,
  borderTopLeftRadius,
  borderTopRightRadius,
  borderBottomLeftRadius,
  borderBottomRightRadius,
  blurTarget,
  intensity,
  webStyleHandled = false,
  rotated = false,
  specularRim = true,
}: FrostedGlassBackdropProps): React.JSX.Element | null {
  const contextTarget = useFrostedBlurTarget();
  const resolvedTarget = blurTarget !== undefined ? blurTarget : contextTarget;

  const radiusStyle = useMemo<ViewStyle>(
    () => ({
      ...(typeof borderRadius === 'number' ? { borderRadius } : null),
      ...(typeof borderTopLeftRadius === 'number' ? { borderTopLeftRadius } : null),
      ...(typeof borderTopRightRadius === 'number' ? { borderTopRightRadius } : null),
      ...(typeof borderBottomLeftRadius === 'number' ? { borderBottomLeftRadius } : null),
      ...(typeof borderBottomRightRadius === 'number' ? { borderBottomRightRadius } : null),
    }),
    [
      borderRadius,
      borderTopLeftRadius,
      borderTopRightRadius,
      borderBottomLeftRadius,
      borderBottomRightRadius,
    ],
  );

  if (Platform.OS === 'web') {
    if (webStyleHandled) return null;
    const webStyle =
      variant === 'cinema'
        ? (getCinemaGlassStyle(mapToCinemaKind(kind), true) as ViewStyle)
        : (getWebFrostedSurfaceCss(
            FROSTED_GLASS_THEMES[variant],
            mapToFrostedKind(kind),
          ) as unknown as ViewStyle);
    return (
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          radiusStyle,
          webStyle,
          { zIndex: 0, overflow: 'hidden' },
        ]}
      >
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              opacity: 0.036,
              backgroundImage: FROSTED_GLASS_GRAIN_DATA_URI,
            } as unknown as ViewStyle,
          ]}
        />
      </View>
    );
  }

  // 影院悬浮小圆钮/胶囊位于 60fps 视频帧之上，且 Android 90° 旋转伪横屏下 Dimezis BlurView 会按竖屏宽度硬截断：
  // 上述场景禁用 Android 实时 BlurView，统一由均匀通透深烟玻 + 1px 镜面亮边承接，杜绝一半透明一半实黑的断层。
  const cinemaPolicy =
    variant === 'cinema'
      ? resolveCinemaNativeBlurPolicy({
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
          kind: mapToCinemaKind(kind),
          rotated,
        })
      : null;
  const skipHeavyVideoCompactBlur = variant === 'cinema' && isCompactSurface(kind);
  const allowAndroidBlurForSurface =
    !skipHeavyVideoCompactBlur &&
    !rotated &&
    (cinemaPolicy ? cinemaPolicy.enableAndroidLiveBlur : true);
  const canBlurAndroid =
    allowAndroidBlurForSurface && Platform.OS === 'android' && Boolean(resolvedTarget);
  const canBlurNative = !skipHeavyVideoCompactBlur && (Platform.OS === 'ios' || canBlurAndroid);
  const resolvedIntensity = intensity ?? resolveDefaultIntensity(kind, variant);
  const scrimColor = resolveTintScrim(variant, kind, canBlurNative, tintColor);
  const rimColor = resolveSpecularColor(variant);

  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        radiusStyle,
        styles.backdropClip,
      ]}
    >
      {canBlurNative ? (
        <BlurView
          pointerEvents="none"
          tint={resolveNativeTint(variant)}
          intensity={resolvedIntensity}
          blurMethod={canBlurAndroid ? 'dimezisBlurView' : 'none'}
          blurTarget={canBlurAndroid ? (resolvedTarget ?? undefined) : undefined}
          blurReductionFactor={resolveBlurReductionFactor(kind)}
          style={[StyleSheet.absoluteFill, radiusStyle]}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          radiusStyle,
          { backgroundColor: scrimColor },
        ]}
      />
      {specularRim ? (
        <View
          pointerEvents="none"
          style={[
            styles.topRim,
            { backgroundColor: rimColor },
          ]}
        />
      ) : null}
    </View>
  );
}

/**
 * 辅助判断当前平台下外层容器是否应设为透明（把底色交给 FrostedGlassBackdrop 的 BlurView + 染色层），
 * 避免父容器自身不透明色盖住或叠加出脏灰感。
 */
export function useNativeGlassContainerBg(
  fallbackBg: string,
  blurTargetOverride?: FrostedBlurTargetRef | null,
): string {
  const contextTarget = useFrostedBlurTarget();
  if (Platform.OS === 'web') return 'transparent';
  if (Platform.OS === 'ios') return 'transparent';
  const target = blurTargetOverride !== undefined ? blurTargetOverride : contextTarget;
  return target ? 'transparent' : fallbackBg;
}

const styles = StyleSheet.create({
  backdropClip: {
    overflow: 'hidden',
    zIndex: 0,
  },
  topRim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: StyleSheet.hairlineWidth * 1.5,
  },
});
