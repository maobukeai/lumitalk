/**
 * 晴语（LumiTalk）v2.0 晨光温暖风 Design Tokens
 * 严格对齐设计规格说明书 v2.0 第 3.1 节与 design/styles.css。
 * 纯 TypeScript 常量，零 React / React Native / I/O 依赖。
 */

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
export const dawnPalette = {
  canvas: '#FAF8F4',
  surface: '#FFFFFF',
  surfaceAndroid: '#FFFEFC',
  surfaceTranslucent: 'rgba(255, 255, 255, 0.86)',
  surfaceSubtle: '#F3EFE8',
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
  warmDeep: '#C9602E',
  warmSoft: '#FFF2E6',
  warmBorder: 'rgba(238, 120, 66, 0.28)',
  hairline: 'rgba(25, 74, 59, 0.085)',
  hairlineStrong: 'rgba(25, 74, 59, 0.14)',
} as const;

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
