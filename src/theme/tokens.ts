/**
 * 晴语（LumiTalk）v2.0 晨光温暖风 Design Tokens
 * 严格对齐设计规格说明书 v2.0 第 3.1 节与 design/styles.css。
 * 纯 TypeScript 常量，零 React / React Native / I/O 依赖。
 */

import type { UiPreset } from '../domain/types';
import { presets, tint } from './presets';

export const colors = {
  bg: {
    canvas: '#FAF7F2',
    surface: '#FFFFFF',
    subtle: '#F3ECE1',
  },
  brand: {
    primary: '#E8833A',
    primaryDeep: '#B95419',
    primarySoft: '#FDEEE2',
    accent: '#4E9F78',
    accentSoft: '#EAF4EE',
  },
  text: {
    primary: '#24211E',
    secondary: '#6E665E',
    muted: '#938A80',
  },
  border: {
    subtle: '#EAE2D6',
  },
  status: {
    warning: '#D9822B',
    warningSoft: '#FDF3E6',
    danger: '#C84B31',
    dangerSoft: '#FCECE8',
  },
} as const;

/**
 * 朝霞书语（Dawn Mist）统一语义色板
 * 收敛全站 18 处局部松绿 / 暖橙 / 宣纸常量为单一权威来源，
 * 同时保持下方 v2.0 `colors` 字段向后兼容。
 */
export interface AppSurfacePalette {
  readonly preset: UiPreset;
  readonly primarySolid: string;
  readonly mode: 'dawn' | 'obsidian';
  readonly isDark: boolean;
  readonly canvas: string;
  readonly surface: string;
  readonly surfaceAndroid: string;
  readonly surfaceTranslucent: string;
  readonly surfaceSubtle: string;
  readonly surfaceElevated: string;
  readonly ink: string;
  readonly muted: string;
  readonly subtle: string;
  readonly navInactive: string;
  readonly pine: string;
  readonly pineDark: string;
  readonly pineSoft: string;
  readonly pineSoftTint: string;
  readonly pineIndicator: string;
  readonly pineBorder: string;
  readonly warm: string;
  readonly warmDeep: string;
  readonly warmSoft: string;
  readonly warmBorder: string;
  readonly hairline: string;
  readonly hairlineStrong: string;
  readonly specularRim: string;
  readonly ambientGlowPrimary: string;
  readonly ambientGlowSecondary: string;
  readonly glassNavBg: string;
  readonly glassPillBg: string;
}

export const dawnPalette: AppSurfacePalette = {
  preset: 'classic',
  primarySolid: '#195E47',
  mode: 'dawn',
  isDark: false,
  canvas: '#FAF8F4',
  surface: '#FFFFFF',
  surfaceAndroid: '#FFFEFC',
  surfaceTranslucent: 'rgba(255, 255, 255, 0.86)',
  surfaceSubtle: '#F3EFE8',
  surfaceElevated: 'rgba(255, 255, 255, 0.94)',
  ink: '#1B211E',
  muted: '#5C6661',
  subtle: '#66706A',
  navInactive: '#626B66',
  pine: '#195E47',
  pineDark: '#144B38',
  pineSoft: '#E8F4EF',
  pineSoftTint: 'rgba(25, 94, 71, 0.08)',
  pineIndicator: 'rgba(25, 94, 71, 0.09)',
  pineBorder: 'rgba(25, 94, 71, 0.22)',
  warm: '#EE7842',
  warmDeep: '#AC491D',
  warmSoft: '#FFF2E6',
  warmBorder: 'rgba(238, 120, 66, 0.28)',
  hairline: 'rgba(25, 74, 59, 0.085)',
  hairlineStrong: 'rgba(25, 74, 59, 0.14)',
  specularRim: 'rgba(255, 255, 255, 0.88)',
  ambientGlowPrimary: 'rgba(25, 94, 71, 0.10)',
  ambientGlowSecondary: 'rgba(238, 120, 66, 0.12)',
  glassNavBg: 'rgba(250, 248, 244, 0.86)',
  glassPillBg: 'rgba(255, 255, 255, 0.82)',
};

/**
 * 暗夜琉璃（Obsidian Glass）深空磨砂色板
 * 深黑曜石画布（#0A0B0E）+ 1px 镜面亮边 + 柔和翡翠松绿与暖琥珀流光背衬。
 */
export const obsidianPalette: AppSurfacePalette = {
  preset: 'classic',
  primarySolid: '#18755A',
  mode: 'obsidian',
  isDark: true,
  canvas: '#0A0B0E',
  surface: '#14171F',
  surfaceAndroid: '#14171F',
  surfaceTranslucent: 'rgba(20, 24, 33, 0.78)',
  surfaceSubtle: '#1B202B',
  surfaceElevated: 'rgba(26, 31, 42, 0.90)',
  ink: '#F3F6FA',
  muted: '#A6B2C0',
  subtle: '#7F8C9B',
  navInactive: '#8B96A6',
  pine: '#4CE0A8',
  pineDark: '#2CB683',
  pineSoft: 'rgba(76, 224, 168, 0.14)',
  pineSoftTint: 'rgba(76, 224, 168, 0.12)',
  pineIndicator: 'rgba(76, 224, 168, 0.16)',
  pineBorder: 'rgba(76, 224, 168, 0.34)',
  warm: '#FF8A4C',
  warmDeep: '#E36B2C',
  warmSoft: 'rgba(255, 138, 76, 0.16)',
  warmBorder: 'rgba(255, 138, 76, 0.36)',
  hairline: 'rgba(255, 255, 255, 0.10)',
  hairlineStrong: 'rgba(255, 255, 255, 0.18)',
  specularRim: 'rgba(255, 255, 255, 0.24)',
  ambientGlowPrimary: 'rgba(76, 224, 168, 0.20)',
  ambientGlowSecondary: 'rgba(90, 152, 255, 0.20)',
  glassNavBg: 'rgba(12, 14, 19, 0.80)',
  glassPillBg: 'rgba(22, 26, 36, 0.76)',
};

const paletteCache = new Map<string, AppSurfacePalette>();

/** 与原生柔光层共用色值，保持换页时的画布连续。 */
export function pageGlow(palette: AppSurfacePalette) {
  return `radial-gradient(ellipse 92% 48% at 10% 4%, ${palette.ambientGlowPrimary} 0%, transparent 67%), radial-gradient(ellipse 90% 47% at 55% 49%, ${palette.ambientGlowSecondary} 0%, transparent 72%)`;
}

// 同一搭配总是返回同一个对象，避免频繁重建各页面的 StyleSheet。
export function getAppPalette(mode: 'dawn' | 'obsidian', preset: UiPreset = 'classic'): AppSurfacePalette {
  const isDark = mode === 'obsidian';
  const base = isDark ? obsidianPalette : dawnPalette;
  if (preset === 'classic' || !Object.prototype.hasOwnProperty.call(presets, preset)) return base;
  const key = preset + '-' + mode;
  const cached = paletteCache.get(key);
  if (cached) return cached;
  const style = presets[preset];
  const vision = isDark ? style.night : style;
  const { canvas, primary: pine, warm } = vision;
  const surface = isDark ? style.night.surface : '#FFFFFF';
  const palette: AppSurfacePalette = {
    ...base, preset, canvas, surface, pine, warm,
    primarySolid: style.primary,
    surfaceAndroid: surface,
    surfaceTranslucent: tint(surface, isDark ? 0.86 : 0.88),
    surfaceSubtle: isDark ? style.night.raised : style.soft,
    surfaceElevated: tint(isDark ? style.night.raised : surface, 0.96),
    ink: isDark ? '#F6F6FE' : style.ink,
    muted: isDark ? '#BEC1D2' : style.muted,
    subtle: isDark ? '#A3ABC0' : style.muted,
    navInactive: isDark ? '#B0B7CD' : style.muted,
    pineDark: isDark ? style.night.primary : style.deep,
    pineSoft: isDark ? tint(pine, 0.15) : style.soft,
    pineSoftTint: tint(pine, isDark ? 0.12 : 0.075),
    pineIndicator: tint(pine, isDark ? 0.16 : 0.095),
    pineBorder: tint(pine, isDark ? 0.36 : 0.22),
    warmDeep: isDark ? warm : style.warmText,
    warmSoft: isDark ? tint(warm, 0.14) : style.warmSoft,
    warmBorder: tint(warm, isDark ? 0.36 : 0.28),
    hairline: isDark ? base.hairline : tint(style.deep, 0.09),
    hairlineStrong: isDark ? base.hairlineStrong : tint(style.deep, 0.16),
    ambientGlowPrimary: tint(isDark ? pine : style.light, isDark ? 0.16 : 0.15),
    ambientGlowSecondary: tint(warm, isDark ? 0.10 : 0.12),
    glassNavBg: tint(canvas, isDark ? 0.87 : 0.9),
    glassPillBg: tint(surface, isDark ? 0.86 : 0.88),
  };
  paletteCache.set(key, palette);
  return palette;
}

export interface DensitySpacingProfile {
  readonly mode: 'compact' | 'comfortable';
  /** Atlassian 对应 Token 名 */
  readonly tokenLabel: 'space.100' | 'space.200';
  readonly cardPadding: number;
  readonly cardPaddingWide: number;
  readonly cardGap: number;
  readonly sectionGap: number;
  readonly stackGap: number;
}

export function resolveDensitySpacing(
  mode: 'compact' | 'comfortable',
): DensitySpacingProfile {
  if (mode === 'compact') {
    return {
      mode: 'compact',
      tokenLabel: 'space.100',
      cardPadding: 12,
      cardPaddingWide: 16,
      cardGap: 12,
      sectionGap: 16,
      stackGap: 8,
    };
  }
  return {
    mode: 'comfortable',
    tokenLabel: 'space.200',
    cardPadding: 16,
    cardPaddingWide: 24,
    cardGap: 16,
    sectionGap: 24,
    stackGap: 12,
  };
}

export const radius = {
  xs: 8,
  sm: 12,
  card: 20,
  cardLarge: 22,
  control: 16,
  pill: 999,
} as const;

/**
 * 统一 4px/8px 空间阶梯（整合 Fluent 2 / IBM Carbon / Atlassian Design）
 * 保留原有语义别名（xs/sm/md/lg/page/cardGap/sectionGap）向后兼容。
 */
export const spacing = {
  0: 0,
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  2.5: 10,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
  20: 80,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
  page: 20,
  cardGap: 16,
  sectionGap: 24,
} as const;

/**
 * Material Design 3 五档官方响应式断点（dp/px）
 * compact: <600 | medium: 600–839 | expanded: 840–1199 | large: 1200–1599 | xlarge: >=1600
 */
export const breakpoints = {
  compact: 0,
  medium: 600,
  expanded: 840,
  large: 1200,
  xlarge: 1600,
} as const;

export type LayoutBreakpoint = keyof typeof breakpoints;

export function resolveLayoutBreakpoint(width: number): LayoutBreakpoint {
  if (width >= breakpoints.xlarge) return 'xlarge';
  if (width >= breakpoints.large) return 'large';
  if (width >= breakpoints.expanded) return 'expanded';
  if (width >= breakpoints.medium) return 'medium';
  return 'compact';
}

/** Apple HIG (44×44) & Material / Fluent (48×48) 触控热区标准 */
export const touchTargets = {
  minIosWeb: 44,
  minAndroid: 48,
  minGap: 8,
} as const;

/** 根据视觉控件尺寸自动计算满足 44×44 触控热区的最小 hitSlop */
export function resolveTouchHitSlop(
  visualSize: number,
  minTarget: number = touchTargets.minIosWeb,
): { top: number; bottom: number; left: number; right: number } | undefined {
  const pad = Math.ceil(Math.max(0, minTarget - visualSize) / 2);
  if (pad <= 0) return undefined;
  return { top: pad, bottom: pad, left: pad, right: pad };
}

export const typography = {
  fontFamily: {
    serif: '"Songti SC", "Source Han Serif SC", "Microsoft YaHei", serif',
    sans: '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  },
  size: {
    xs: 12,
    sm: 13,
    base: 15,
    md: 16,
    lg: 18,
    xl: 22,
    xxl: 26,
  },
  lineHeight: {
    tight: 1.25,
    normal: 1.55,
    relaxed: 1.7,
  },
} as const;

export const elevation = {
  card: {
    shadowColor: '#24211E',
    shadowOpacity: 0.035,
    shadowRadius: 12,
    shadowOffsetY: 2,
    elevation: 1,
  },
} as const;

export const iconTokens = {
  strokeWidth: 1.75,
  defaultSize: 20,
} as const;

export const tokens = {
  colors,
  dawn: dawnPalette,
  obsidian: obsidianPalette,
  bg: colors.bg,
  brand: colors.brand,
  text: colors.text,
  border: colors.border,
  status: colors.status,
  radius,
  spacing,
  breakpoints,
  touchTargets,
  typography,
  elevation,
  icon: iconTokens,
} as const;

export type ThemeTokens = typeof tokens;
