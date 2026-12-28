/**
 * 晴语（LumiTalk）共享磨砂玻璃视觉系统 V3（漫画阅读器 + 小说阅读器通用，零平台依赖）
 *
 * 设计要点：
 * - 默认主题为「朝霞浅白」（#F5F2EA），与晴语书城 / 书架 / 对话页面保持视觉一体；
 * - 真正可见的 4 层通透毛玻璃：
 *   1. 66%–80% 透光多段线性渐变底色（避免 95% 实底遮死 blur）；
 *   2. 高饱和 backdrop-filter: blur(32px–38px) saturate(195%–210%)；
 *   3. 1px–1.5px 顶部镜面高光线（specular rim）；
 *   4. 内联 SVG 微蚀刻磨砂颗粒纹理（zero external CDN）。
 * - 抽屉遮罩层不做二次模糊，使后方漫画画面或书页文字在玻璃边缘形成真实锐利折射。
 */

export type FrostedThemeKey = 'paper' | 'gray' | 'dark';

export type FrostedSurfaceKind =
  | 'bar'
  | 'bottom'
  | 'drawer'
  | 'sideDrawer'
  | 'pill'
  | 'corner'
  | 'popover';

export type FloatingIslandGlassKind = 'island' | 'dock' | 'pill' | 'corner';

export type ComicAtmospherePresetKey = 'day' | 'warm' | 'night';

export interface FrostedGlassTokens {
  readonly key: FrostedThemeKey;
  readonly label: string;
  readonly isDark: boolean;
  readonly canvas: string;
  /** Paper tint behind text controls when the browser cannot blur the book iframe. */
  readonly islandBase?: string;
  readonly glassBarBg: string;
  readonly glassBarFallback: string;
  readonly glassBottomBg: string;
  readonly glassBottomFallback: string;
  readonly glassDrawerBg: string;
  readonly glassDrawerFallback: string;
  readonly glassPillBg: string;
  readonly glassPillFallback: string;
  readonly cardBg: string;
  readonly cardHoverBg: string;
  readonly recessedBg: string;
  readonly segActiveBg: string;
  readonly segActiveInk: string;
  readonly segActiveShadow: string;
  readonly border: string;
  readonly specular: string;
  readonly shadowBar: string;
  readonly shadowBottom: string;
  readonly shadowDrawer: string;
  readonly shadowSideDrawer: string;
  readonly shadowFloat: string;
  readonly ink: string;
  readonly ink2: string;
  readonly muted: string;
  readonly track: string;
  readonly accent: string;
  readonly accentBright: string;
  readonly accentSoft: string;
  readonly accentBorder: string;
  readonly amber: string;
  readonly amberSoft: string;
  readonly backdrop: string;
  readonly cornerBg: string;
  readonly cornerInk: string;
  readonly cornerBorder: string;
  readonly followGradient: string;
}

/** 纯内联 SVG 细磨砂微颗粒数据 URI（无外链、可离线） */
export const FROSTED_GLASS_GRAIN_DATA_URI =
  "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 120 120' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='120' height='120' filter='url(%23n)'/%3E%3C/svg%3E\")";

export const FROSTED_GLASS_THEMES: Record<FrostedThemeKey, FrostedGlassTokens> = {
  paper: {
    key: 'paper',
    label: '朝霞浅白',
    isDark: false,
    canvas: '#F5F2EA',
    glassBarBg:
      'linear-gradient(180deg, rgba(254, 253, 250, 0.78) 0%, rgba(248, 245, 238, 0.66) 100%)',
    glassBarFallback: 'rgba(252, 250, 245, 0.95)',
    glassBottomBg:
      'linear-gradient(180deg, rgba(252, 250, 245, 0.70) 0%, rgba(249, 246, 239, 0.84) 100%)',
    glassBottomFallback: 'rgba(251, 249, 243, 0.96)',
    glassDrawerBg:
      'linear-gradient(160deg, rgba(255, 254, 251, 0.80) 0%, rgba(247, 244, 237, 0.70) 52%, rgba(238, 246, 241, 0.76) 100%)',
    glassDrawerFallback: 'rgba(252, 250, 245, 0.96)',
    glassPillBg:
      'linear-gradient(155deg, rgba(255, 255, 255, 0.80) 0%, rgba(246, 244, 238, 0.68) 100%)',
    glassPillFallback: 'rgba(253, 252, 248, 0.95)',
    cardBg: 'rgba(255, 255, 255, 0.62)',
    cardHoverBg: 'rgba(255, 255, 255, 0.84)',
    recessedBg: 'rgba(21, 48, 37, 0.058)',
    segActiveBg: 'rgba(255, 255, 255, 0.94)',
    segActiveInk: '#145B43',
    segActiveShadow:
      '0 2px 10px rgba(20, 48, 36, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
    border: 'rgba(24, 52, 40, 0.11)',
    specular: 'rgba(255, 255, 255, 0.90)',
    shadowBar:
      '0 6px 24px rgba(15, 30, 24, 0.08), inset 0 -1px 0 rgba(255, 255, 255, 0.90)',
    shadowBottom:
      '0 -8px 28px rgba(15, 30, 24, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
    shadowDrawer:
      '0 -18px 46px rgba(18, 34, 27, 0.16), 0 -2px 10px rgba(18, 34, 27, 0.06), inset 0 1.5px 0 rgba(255, 255, 255, 0.90)',
    shadowSideDrawer:
      '14px 0 42px rgba(18, 34, 27, 0.14), inset -1px 0 0 rgba(255, 255, 255, 0.88)',
    shadowFloat:
      '0 12px 32px rgba(18, 34, 27, 0.16), 0 2px 8px rgba(18, 34, 27, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.90)',
    ink: '#172720',
    ink2: '#3A5046',
    muted: '#667A71',
    track: 'rgba(24, 52, 40, 0.14)',
    accent: '#1B7655',
    accentBright: '#146246',
    accentSoft: 'rgba(27, 118, 85, 0.12)',
    accentBorder: 'rgba(27, 118, 85, 0.45)',
    amber: '#C97D1B',
    amberSoft: 'rgba(201, 125, 27, 0.14)',
    backdrop: 'rgba(22, 34, 28, 0.18)',
    cornerBg: 'rgba(253, 251, 247, 0.72)',
    cornerInk: '#1B2C24',
    cornerBorder: 'rgba(255, 255, 255, 0.78)',
    followGradient: 'linear-gradient(135deg, #25916A 0%, #166548 100%)',
  },
  gray: {
    key: 'gray',
    label: '影灰磨砂',
    isDark: true,
    canvas: '#242930',
    glassBarBg:
      'linear-gradient(180deg, rgba(44, 50, 58, 0.72) 0%, rgba(36, 41, 49, 0.60) 100%)',
    glassBarFallback: 'rgba(40, 46, 54, 0.95)',
    glassBottomBg:
      'linear-gradient(180deg, rgba(38, 44, 52, 0.64) 0%, rgba(31, 36, 43, 0.78) 100%)',
    glassBottomFallback: 'rgba(35, 41, 49, 0.96)',
    glassDrawerBg:
      'linear-gradient(160deg, rgba(46, 53, 62, 0.76) 0%, rgba(34, 40, 48, 0.68) 55%, rgba(32, 44, 42, 0.74) 100%)',
    glassDrawerFallback: 'rgba(39, 46, 55, 0.96)',
    glassPillBg:
      'linear-gradient(155deg, rgba(50, 58, 68, 0.76) 0%, rgba(35, 41, 49, 0.68) 100%)',
    glassPillFallback: 'rgba(43, 50, 59, 0.95)',
    cardBg: 'rgba(255, 255, 255, 0.08)',
    cardHoverBg: 'rgba(255, 255, 255, 0.14)',
    recessedBg: 'rgba(12, 16, 20, 0.30)',
    segActiveBg: 'rgba(46, 164, 120, 0.92)',
    segActiveInk: '#FFFFFF',
    segActiveShadow:
      '0 2px 10px rgba(46, 164, 120, 0.32), inset 0 1px 0 rgba(255, 255, 255, 0.25)',
    border: 'rgba(255, 255, 255, 0.13)',
    specular: 'rgba(255, 255, 255, 0.24)',
    shadowBar:
      '0 6px 24px rgba(0, 0, 0, 0.26), inset 0 -1px 0 rgba(255, 255, 255, 0.20)',
    shadowBottom:
      '0 -8px 28px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
    shadowDrawer:
      '0 -18px 46px rgba(0, 0, 0, 0.42), inset 0 1.5px 0 rgba(255, 255, 255, 0.24)',
    shadowSideDrawer:
      '14px 0 42px rgba(0, 0, 0, 0.42), inset -1px 0 0 rgba(255, 255, 255, 0.20)',
    shadowFloat:
      '0 14px 36px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
    ink: '#F3F7F5',
    ink2: '#CCD7D2',
    muted: '#98A8A1',
    track: 'rgba(255, 255, 255, 0.18)',
    accent: '#2EA478',
    accentBright: '#5CE0AE',
    accentSoft: 'rgba(46, 164, 120, 0.22)',
    accentBorder: 'rgba(92, 224, 174, 0.52)',
    amber: '#F0B054',
    amberSoft: 'rgba(240, 176, 84, 0.20)',
    backdrop: 'rgba(8, 10, 14, 0.34)',
    cornerBg: 'rgba(34, 40, 48, 0.68)',
    cornerInk: '#F1F6F3',
    cornerBorder: 'rgba(255, 255, 255, 0.18)',
    followGradient: 'linear-gradient(135deg, #2EA478 0%, #1F7C59 100%)',
  },
  dark: {
    key: 'dark',
    label: '暗夜磨砂',
    isDark: true,
    canvas: '#0A0D10',
    glassBarBg:
      'linear-gradient(180deg, rgba(20, 26, 32, 0.68) 0%, rgba(14, 18, 23, 0.56) 100%)',
    glassBarFallback: 'rgba(18, 23, 28, 0.95)',
    glassBottomBg:
      'linear-gradient(180deg, rgba(16, 21, 27, 0.60) 0%, rgba(12, 16, 20, 0.76) 100%)',
    glassBottomFallback: 'rgba(15, 20, 25, 0.96)',
    glassDrawerBg:
      'linear-gradient(160deg, rgba(24, 31, 38, 0.74) 0%, rgba(15, 20, 25, 0.66) 55%, rgba(16, 28, 25, 0.72) 100%)',
    glassDrawerFallback: 'rgba(19, 25, 31, 0.96)',
    glassPillBg:
      'linear-gradient(155deg, rgba(26, 34, 42, 0.74) 0%, rgba(16, 21, 27, 0.66) 100%)',
    glassPillFallback: 'rgba(21, 27, 34, 0.95)',
    cardBg: 'rgba(255, 255, 255, 0.068)',
    cardHoverBg: 'rgba(255, 255, 255, 0.12)',
    recessedBg: 'rgba(0, 0, 0, 0.34)',
    segActiveBg: 'rgba(46, 164, 120, 0.92)',
    segActiveInk: '#FFFFFF',
    segActiveShadow:
      '0 2px 10px rgba(46, 164, 120, 0.34), inset 0 1px 0 rgba(255, 255, 255, 0.25)',
    border: 'rgba(255, 255, 255, 0.12)',
    specular: 'rgba(255, 255, 255, 0.20)',
    shadowBar:
      '0 6px 24px rgba(0, 0, 0, 0.34), inset 0 -1px 0 rgba(255, 255, 255, 0.18)',
    shadowBottom:
      '0 -8px 28px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.18)',
    shadowDrawer:
      '0 -18px 48px rgba(0, 0, 0, 0.55), inset 0 1.5px 0 rgba(255, 255, 255, 0.20)',
    shadowSideDrawer:
      '14px 0 46px rgba(0, 0, 0, 0.54), inset -1px 0 0 rgba(255, 255, 255, 0.18)',
    shadowFloat:
      '0 14px 36px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.20)',
    ink: '#F2F7F5',
    ink2: '#C6D3CD',
    muted: '#8FA098',
    track: 'rgba(255, 255, 255, 0.17)',
    accent: '#2EA478',
    accentBright: '#5CE0AE',
    accentSoft: 'rgba(46, 164, 120, 0.20)',
    accentBorder: 'rgba(92, 224, 174, 0.52)',
    amber: '#F0B054',
    amberSoft: 'rgba(240, 176, 84, 0.20)',
    backdrop: 'rgba(0, 0, 0, 0.36)',
    cornerBg: 'rgba(16, 21, 27, 0.66)',
    cornerInk: '#F1F6F3',
    cornerBorder: 'rgba(255, 255, 255, 0.16)',
    followGradient: 'linear-gradient(135deg, #2EA478 0%, #1E7B58 100%)',
  },
};

function parseHexRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgbaOf(rgb: [number, number, number], delta: number, alpha: number): string {
  return `rgba(${clampByte(rgb[0] + delta)}, ${clampByte(rgb[1] + delta)}, ${clampByte(rgb[2] + delta)}, ${alpha})`;
}

/**
 * 为小说阅读器的任意纸张主题（素白/羊皮/古籍/豆沙/绯樱/天青/墨水屏/深夜/墨蓝/纯黑/自定义）
 * 动态派生协调的 V3 磨砂玻璃令牌，使浅色/暖色/暗夜纸张均呈现真正通透的毛玻璃质感。
 */
export function buildTintedFrostedTokens(options: {
  paperBg: string;
  isDark: boolean;
  accent?: string;
  warm?: string;
  ink?: string;
  inkMuted?: string;
}): FrostedGlassTokens {
  const base = options.isDark ? FROSTED_GLASS_THEMES.dark : FROSTED_GLASS_THEMES.paper;
  const rgb = parseHexRgb(options.paperBg);
  if (!rgb) {
    return {
      ...base,
      islandBase: base.glassPillFallback,
      ...(options.accent ? { accent: options.accent } : {}),
      ...(options.ink ? { ink: options.ink } : {}),
      ...(options.inkMuted ? { muted: options.inkMuted } : {}),
    };
  }

  if (options.isDark) {
    return {
      ...base,
      canvas: options.paperBg,
      islandBase: rgbaOf(rgb, 10, 0.94),
      glassBarBg: `linear-gradient(180deg, ${rgbaOf(rgb, 14, 0.72)} 0%, ${rgbaOf(rgb, 6, 0.58)} 100%)`,
      glassBarFallback: rgbaOf(rgb, 10, 0.95),
      glassBottomBg: `linear-gradient(180deg, ${rgbaOf(rgb, 8, 0.62)} 0%, ${rgbaOf(rgb, 2, 0.78)} 100%)`,
      glassBottomFallback: rgbaOf(rgb, 6, 0.96),
      glassDrawerBg: `linear-gradient(160deg, ${rgbaOf(rgb, 18, 0.76)} 0%, ${rgbaOf(rgb, 8, 0.68)} 56%, ${rgbaOf(rgb, 12, 0.74)} 100%)`,
      glassDrawerFallback: rgbaOf(rgb, 12, 0.96),
      glassPillBg: `linear-gradient(155deg, ${rgbaOf(rgb, 20, 0.76)} 0%, ${rgbaOf(rgb, 8, 0.66)} 100%)`,
      glassPillFallback: rgbaOf(rgb, 14, 0.95),
      cornerBg: rgbaOf(rgb, 8, 0.68),
      ...(options.accent ? { accent: options.accent } : {}),
      ...(options.warm ? { amber: options.warm } : {}),
      ...(options.ink ? { ink: options.ink } : {}),
      ...(options.inkMuted ? { muted: options.inkMuted } : {}),
    };
  }

  // 日间浅色主题：调高白度与 68%–80% 通透渐变，确保文字与背景清晰穿透折射
  const hi: [number, number, number] = [
    clampByte(rgb[0] * 0.45 + 255 * 0.55),
    clampByte(rgb[1] * 0.45 + 255 * 0.55),
    clampByte(rgb[2] * 0.45 + 255 * 0.55),
  ];
  const mid: [number, number, number] = [
    clampByte(rgb[0] * 0.72 + 255 * 0.28),
    clampByte(rgb[1] * 0.72 + 255 * 0.28),
    clampByte(rgb[2] * 0.72 + 255 * 0.28),
  ];

  return {
    ...base,
    canvas: options.paperBg,
    islandBase: rgbaOf(hi, 0, 0.92),
    glassBarBg: `linear-gradient(180deg, ${rgbaOf(hi, 0, 0.78)} 0%, ${rgbaOf(mid, 0, 0.66)} 100%)`,
    glassBarFallback: rgbaOf(hi, 0, 0.95),
    glassBottomBg: `linear-gradient(180deg, ${rgbaOf(hi, 0, 0.70)} 0%, ${rgbaOf(mid, 0, 0.84)} 100%)`,
    glassBottomFallback: rgbaOf(hi, 0, 0.96),
    glassDrawerBg: `linear-gradient(160deg, ${rgbaOf(hi, 2, 0.80)} 0%, ${rgbaOf(mid, 0, 0.69)} 54%, ${rgbaOf(rgb, 4, 0.75)} 100%)`,
    glassDrawerFallback: rgbaOf(hi, 0, 0.96),
    glassPillBg: `linear-gradient(155deg, ${rgbaOf(hi, 4, 0.80)} 0%, ${rgbaOf(mid, 0, 0.68)} 100%)`,
    glassPillFallback: rgbaOf(hi, 2, 0.95),
    cornerBg: rgbaOf(hi, 0, 0.72),
    ...(options.accent
      ? { accent: options.accent, accentBright: options.accent, segActiveInk: options.accent }
      : {}),
    ...(options.warm ? { amber: options.warm } : {}),
    ...(options.ink ? { ink: options.ink } : {}),
    ...(options.inkMuted ? { muted: options.inkMuted } : {}),
  };
}

/**
 * 返回 Web DOM / React Native Web 可直接展开的磨砂玻璃样式对象。
 */
export function getWebFrostedSurfaceCss(
  tokens: FrostedGlassTokens,
  kind: FrostedSurfaceKind
): Record<string, string> {
  switch (kind) {
    case 'bar':
      return {
        backgroundImage: tokens.glassBarBg,
        backgroundColor: 'transparent',
        backdropFilter: 'blur(32px) saturate(195%)',
        WebkitBackdropFilter: 'blur(32px) saturate(195%)',
        boxShadow: tokens.shadowBar,
      };
    case 'bottom':
      return {
        backgroundImage: tokens.glassBottomBg,
        backgroundColor: 'transparent',
        backdropFilter: 'blur(34px) saturate(200%)',
        WebkitBackdropFilter: 'blur(34px) saturate(200%)',
        boxShadow: tokens.shadowBottom,
      };
    case 'drawer':
      return {
        backgroundImage: tokens.glassDrawerBg,
        backgroundColor: 'transparent',
        backdropFilter: 'blur(38px) saturate(210%)',
        WebkitBackdropFilter: 'blur(38px) saturate(210%)',
        boxShadow: tokens.shadowDrawer,
      };
    case 'sideDrawer':
      return {
        backgroundImage: tokens.glassDrawerBg,
        backgroundColor: 'transparent',
        backdropFilter: 'blur(38px) saturate(210%)',
        WebkitBackdropFilter: 'blur(38px) saturate(210%)',
        boxShadow: tokens.shadowSideDrawer,
      };
    case 'popover':
      return {
        backgroundImage: tokens.glassDrawerBg,
        backgroundColor: 'transparent',
        backdropFilter: 'blur(36px) saturate(205%)',
        WebkitBackdropFilter: 'blur(36px) saturate(205%)',
        boxShadow: tokens.shadowFloat,
      };
    case 'corner':
      return {
        backgroundColor: tokens.cornerBg,
        backdropFilter: 'blur(20px) saturate(185%)',
        WebkitBackdropFilter: 'blur(20px) saturate(185%)',
        boxShadow: tokens.isDark
          ? '0 4px 16px rgba(0, 0, 0, 0.35)'
          : '0 4px 14px rgba(15, 30, 24, 0.14)',
      };
    case 'pill':
    default:
      return {
        backgroundImage: tokens.glassPillBg,
        backgroundColor: 'transparent',
        backdropFilter: 'blur(32px) saturate(200%)',
        WebkitBackdropFilter: 'blur(32px) saturate(200%)',
        boxShadow: tokens.shadowFloat,
      };
  }
}

export function getNativeFrostedBackground(
  tokens: FrostedGlassTokens,
  kind: FrostedSurfaceKind
): string {
  switch (kind) {
    case 'bar':
      return tokens.glassBarFallback;
    case 'bottom':
      return tokens.glassBottomFallback;
    case 'drawer':
    case 'sideDrawer':
    case 'popover':
      return tokens.glassDrawerFallback;
    case 'corner':
      return tokens.cornerBg;
    case 'pill':
    default:
      return tokens.glassPillFallback;
  }
}

/** React Native / RN Web 跨端便捷样式生成器 */
export function getFrostedSurfaceStyle(
  tokens: FrostedGlassTokens,
  kind: FrostedSurfaceKind,
  isWeb: boolean
): Record<string, unknown> {
  if (!isWeb) {
    return { backgroundColor: getNativeFrostedBackground(tokens, kind) };
  }
  return getWebFrostedSurfaceCss(tokens, kind);
}

/**
 * 方案 1 · 冰透液态悬浮岛（Liquid Glass Floating Islands）Web 端样式：
 * 将不透明度压低至 38%–58% 并配合 14–16px 轻度高斯模糊与高饱和折射，
 * 让底层漫画线条与色彩柔和透出、不挡视线，同时用晶亮高光棱线保持文字清晰可读。
 */
export function getFloatingIslandGlassCss(
  tokens: FrostedGlassTokens,
  kind: FloatingIslandGlassKind
): Record<string, string> {
  const isDock = kind === 'dock';
  const blurRadius = isDock ? 16 : 14;
  const satPct = isDock ? 190 : 185;
  const backdrop = `blur(${blurRadius}px) saturate(${satPct}%)`;

  if (tokens.isDark) {
    const isGray = tokens.key === 'gray';
    const bg = isDock
      ? isGray
        ? 'linear-gradient(160deg, rgba(44, 52, 62, 0.58) 0%, rgba(30, 36, 44, 0.46) 100%)'
        : 'linear-gradient(160deg, rgba(24, 32, 40, 0.58) 0%, rgba(14, 19, 25, 0.46) 100%)'
      : isGray
        ? 'linear-gradient(150deg, rgba(48, 56, 66, 0.54) 0%, rgba(32, 38, 46, 0.40) 100%)'
        : 'linear-gradient(150deg, rgba(28, 36, 44, 0.54) 0%, rgba(15, 21, 27, 0.40) 100%)';
    return {
      backgroundImage: bg,
      backgroundColor: tokens.islandBase ?? 'transparent',
      backdropFilter: backdrop,
      WebkitBackdropFilter: backdrop,
      boxShadow: isDock
        ? '0 12px 32px rgba(0, 0, 0, 0.44), 0 2px 8px rgba(0, 0, 0, 0.22), inset 0 1px 0 rgba(255, 255, 255, 0.24)'
        : '0 10px 26px rgba(0, 0, 0, 0.40), 0 1px 4px rgba(0, 0, 0, 0.20), inset 0 1px 0 rgba(255, 255, 255, 0.22)',
    };
  }

  const bg = isDock
    ? 'linear-gradient(160deg, rgba(255, 255, 255, 0.58) 0%, rgba(247, 244, 237, 0.42) 100%)'
    : 'linear-gradient(150deg, rgba(255, 255, 255, 0.54) 0%, rgba(246, 243, 236, 0.38) 100%)';
  return {
    backgroundImage: bg,
    backgroundColor: tokens.islandBase ?? 'transparent',
    backdropFilter: backdrop,
    WebkitBackdropFilter: backdrop,
    boxShadow: isDock
      ? '0 10px 30px rgba(18, 34, 27, 0.13), 0 2px 6px rgba(18, 34, 27, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.96)'
      : '0 8px 24px rgba(18, 34, 27, 0.11), 0 1px 3px rgba(18, 34, 27, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
  };
}

/** 跨端悬浮冰透玻璃样式：Web 走真 backdrop-filter，原生端设为透明交由 FrostedGlassBackdrop 渲染实时模糊 */
export function getFloatingIslandGlassStyle(
  tokens: FrostedGlassTokens,
  kind: FloatingIslandGlassKind,
  isWeb: boolean
): Record<string, unknown> {
  if (!isWeb) {
    return { backgroundColor: 'transparent' };
  }
  return getFloatingIslandGlassCss(tokens, kind);
}

/** 图像的明暗会随每一次翻页变化。给漫画控件保留一层稳定的底色。 */
export function comicControlTint(tokens: FrostedGlassTokens): string {
  return tokens.isDark
    ? tokens.key === 'gray' ? 'rgba(32, 39, 48, 0.86)' : 'rgba(15, 21, 27, 0.86)'
    : 'rgba(255, 253, 249, 0.88)';
}

/** 原生 iOS / Android FrostedGlassBackdrop 对应的低遮挡冰透染色与轻模糊参数 */
export function getFloatingIslandNativeBackdropProps(
  tokens: FrostedGlassTokens,
  kind: FloatingIslandGlassKind
): { readonly intensity: number; readonly tintColor: string } {
  const isDock = kind === 'dock';
  if (tokens.isDark) {
    const isGray = tokens.key === 'gray';
    return {
      intensity: isDock ? 52 : 46,
      tintColor: isGray
        ? isDock
          ? 'rgba(38, 44, 52, 0.42)'
          : 'rgba(38, 44, 52, 0.36)'
        : isDock
          ? 'rgba(16, 22, 28, 0.44)'
          : 'rgba(16, 22, 28, 0.36)',
    };
  }
  return {
    intensity: isDock ? 50 : 44,
    tintColor: isDock ? 'rgba(253, 251, 247, 0.42)' : 'rgba(253, 251, 247, 0.34)',
  };
}

export function getFloatingIslandRimColor(tokens: FrostedGlassTokens): string {
  return tokens.isDark ? 'rgba(255, 255, 255, 0.20)' : 'rgba(255, 255, 255, 0.88)';
}

export function getFloatingIslandInnerChipBg(tokens: FrostedGlassTokens): string {
  return tokens.isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(255, 255, 255, 0.44)';
}

/** 共享的 Web 端微蚀刻颗粒与精密玻璃滑块 CSS 片段 */
export const FROSTED_GLASS_SHARED_CSS = `
/* 纹理只提供默认定位。不能覆盖浮层自身的 fixed 或 absolute。 */
:where(.lt-frosted-grain) {
  position: relative;
}
.lt-frosted-grain::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  opacity: 0.045;
  background-image: ${FROSTED_GLASS_GRAIN_DATA_URI};
  z-index: 0;
}
:where(.lt-frosted-grain) > * {
  position: relative;
  z-index: 1;
}
.lt-frosted-slider {
  -webkit-appearance: none;
  appearance: none;
  /* 保留纤细的视觉轨道，扩大手指可以抓住的区域。 */
  height: 38px;
  margin-block: 0;
  background-size: 100% 6px !important;
  background-repeat: no-repeat !important;
  background-position: center !important;
  touch-action: none;
  border-radius: 999px;
  outline: none;
  cursor: pointer;
}
.lt-frosted-slider:focus-visible {
  outline: 2px solid var(--lt-thumb-color, #1B7655);
  outline-offset: 1px;
}
.lt-frosted-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: #FFFFFF;
  border: 2.5px solid var(--lt-thumb-color, #1B7655);
  box-shadow: 0 2px 8px rgba(16, 36, 28, 0.24), inset 0 1px 0 #FFFFFF;
  transition: transform 130ms ease;
  cursor: pointer;
}
.lt-frosted-slider:active::-webkit-slider-thumb {
  transform: scale(1.12);
}
@media (prefers-reduced-motion: reduce) {
  .lt-frosted-slider::-webkit-slider-thumb { transition: none; }
}
.lt-frosted-slider::-moz-range-thumb {
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: #FFFFFF;
  border: 2.5px solid var(--lt-thumb-color, #1B7655);
  box-shadow: 0 2px 8px rgba(16, 36, 28, 0.24);
  cursor: pointer;
}
@keyframes ltFrostedEqPulse {
  0%, 100% { transform: scaleY(0.35); }
  50% { transform: scaleY(1); }
}
[data-autoscroll-ctrl="1"]:focus {
  outline: none;
}
[data-autoscroll-ctrl="1"]:focus-visible {
  outline: 2px solid rgba(27, 118, 85, 0.45);
  outline-offset: 2px;
}
[data-liquid-island="1"] {
  transition: box-shadow 220ms ease, border-color 220ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-liquid-island="1"]:hover {
  transform: translateY(-1px);
}
[data-dock-tab="1"] {
  transition: background-color 180ms ease, transform 160ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-dock-tab="1"]:hover {
  transform: translateY(-1px);
}
[data-dock-tab="1"]:active {
  transform: scale(0.93);
}
[data-pillar-ctrl="1"] {
  transition: box-shadow 200ms ease, border-color 180ms ease;
}
[data-pillar-ctrl="1"]:focus {
  outline: none;
}
[data-pillar-ctrl="1"]:focus-visible {
  outline: 2px solid rgba(27, 118, 85, 0.55);
  outline-offset: 2px;
}
`;

/** 亮度与暖黄护眼滤镜纯函数（漫画与小说通用） */
export const COMIC_BRIGHTNESS_MIN = 40;
export const COMIC_BRIGHTNESS_MAX = 100;
export const COMIC_EYECARE_MIN = 0;
export const COMIC_EYECARE_MAX = 45;

export function clampComicBrightness(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(COMIC_BRIGHTNESS_MIN, Math.min(COMIC_BRIGHTNESS_MAX, Math.round(value)));
}

export function clampComicEyeCare(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(COMIC_EYECARE_MIN, Math.min(COMIC_EYECARE_MAX, Math.round(value)));
}

export function computeComicDimmerOpacity(brightness: number): number {
  const b = clampComicBrightness(brightness);
  return Number((((100 - b) / 100) * 0.65).toFixed(3));
}

export function computeComicEyeCareOpacity(eyeCare: number): number {
  const e = clampComicEyeCare(eyeCare);
  return Number((e / 100).toFixed(3));
}

export const COMIC_ATMOSPHERE_PRESETS: Record<
  ComicAtmospherePresetKey,
  {
    readonly label: string;
    readonly canvasTheme: FrostedThemeKey;
    readonly brightness: number;
    readonly eyeCare: number;
  }
> = {
  day: { label: '朝霞浅白', canvasTheme: 'paper', brightness: 100, eyeCare: 0 },
  warm: { label: '暖纸护眼', canvasTheme: 'paper', brightness: 88, eyeCare: 22 },
  night: { label: '暗夜防眩', canvasTheme: 'dark', brightness: 68, eyeCare: 12 },
};

export interface TocRangeBucket {
  readonly key: string;
  readonly label: string;
  /** 0-based inclusive start index */
  readonly start: number;
  /** 0-based exclusive end index */
  readonly end: number;
}

/**
 * 为选话目录生成智能分段胶囊（全部 + 分段），方便长篇漫画快速定位。
 */
export function buildTocRangeBuckets(totalCount: number): TocRangeBucket[] {
  if (totalCount <= 0) return [];
  const allBucket: TocRangeBucket = {
    key: 'all',
    label: `全部 (1–${totalCount})`,
    start: 0,
    end: totalCount,
  };
  if (totalCount <= 12) return [allBucket];

  const chunkSize = totalCount <= 30 ? 10 : totalCount <= 120 ? 30 : 50;
  const buckets: TocRangeBucket[] = [allBucket];
  for (let start = 0; start < totalCount; start += chunkSize) {
    const end = Math.min(totalCount, start + chunkSize);
    const padLen = totalCount >= 100 ? 3 : 2;
    const sLabel = String(start + 1).padStart(padLen, '0');
    const eLabel = String(end).padStart(padLen, '0');
    buckets.push({
      key: `${start}-${end}`,
      label: `${sLabel}–${eLabel}`,
      start,
      end,
    });
  }
  return buckets;
}

export function formatClockHHMM(date: Date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
