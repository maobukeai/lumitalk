import { createContext, useContext } from 'react';
import type { ViewStyle } from 'react-native';
import {
  FROSTED_GLASS_GRAIN_DATA_URI,
  FROSTED_GLASS_THEMES,
  getFrostedSurfaceStyle,
  type FrostedGlassTokens,
  type FrostedSurfaceKind,
} from '../reader/frostedGlass';

import { getNativePrefsStorage } from '../../infrastructure/storage/nativePrefsStorage';

export type VideoGlassThemeKey = 'paper' | 'dark';

export const VIDEO_GLASS_THEME_STORAGE_KEY = 'lumitalk.video.glassTheme.v1';
const VIDEO_FROSTED_CSS_ID = 'lumitalk-video-frosted-css-v4';

function isWebEnvironment(): boolean {
  return typeof document !== 'undefined' && typeof window !== 'undefined';
}

function getVideoGlassStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
      return ls;
    }
  } catch {
    // Ignore storage access errors in restricted webviews.
  }
  return getNativePrefsStorage();
}

export function resolveVideoGlassTokens(theme: VideoGlassThemeKey): FrostedGlassTokens {
  return theme === 'dark' ? FROSTED_GLASS_THEMES.dark : FROSTED_GLASS_THEMES.paper;
}

export function loadSavedVideoGlassTheme(): VideoGlassThemeKey {
  try {
    const raw = getVideoGlassStorage()?.getItem(VIDEO_GLASS_THEME_STORAGE_KEY);
    if (raw === 'dark' || raw === 'paper') return raw;
  } catch {
    // Ignore storage access errors in restricted webviews.
  }
  return 'paper';
}

export function persistVideoGlassTheme(theme: VideoGlassThemeKey): void {
  try {
    getVideoGlassStorage()?.setItem(VIDEO_GLASS_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or private mode errors.
  }
}

export const VideoGlassThemeContext = createContext<FrostedGlassTokens>(
  FROSTED_GLASS_THEMES.paper
);

export function useVideoGlassTokens(): FrostedGlassTokens {
  return useContext(VideoGlassThemeContext);
}

/** 格式化倍速文案，确保 1 -> 1.0x、2 -> 2.0x，避免出现 2.x */
export function formatPlaybackRateLabel(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return '1.0x';
  const rounded = Math.round(rate * 100) / 100;
  if (Number.isInteger(rounded)) return `${rounded.toFixed(1)}x`;
  return `${rounded}x`;
}

/** 格式化跳过片头片尾摘要文本 */
export function formatSkipSummary(skipIntroSec: number, skipOutroSec: number): string | null {
  const intro = Math.max(0, Math.floor(skipIntroSec));
  const outro = Math.max(0, Math.floor(skipOutroSec));
  if (intro <= 0 && outro <= 0) return null;
  const fmt = (sec: number) =>
    `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  const parts: string[] = [];
  if (intro > 0) parts.push(`片头 ${fmt(intro)}`);
  if (outro > 0) parts.push(`片尾 ${fmt(outro)}`);
  return `自动跳过${parts.join(' · ')}`;
}

/** 影视剧场页底层暖晨 / 暗夜径向氛围光背景 */
export function getVideoCanvasAmbientStyle(
  tokens: FrostedGlassTokens,
  isWeb: boolean = isWebEnvironment()
): ViewStyle {
  if (!isWeb) {
    return { backgroundColor: tokens.canvas };
  }
  const ambient = tokens.isDark
    ? 'radial-gradient(60% 50% at 12% 6%, rgba(46, 164, 120, 0.16) 0%, transparent 65%), radial-gradient(54% 46% at 88% 12%, rgba(240, 176, 84, 0.10) 0%, transparent 66%), radial-gradient(58% 52% at 50% 96%, rgba(46, 164, 120, 0.08) 0%, transparent 72%)'
    : 'radial-gradient(60% 50% at 12% 6%, rgba(46, 164, 120, 0.13) 0%, transparent 65%), radial-gradient(54% 46% at 88% 12%, rgba(232, 162, 74, 0.14) 0%, transparent 66%), radial-gradient(58% 52% at 50% 96%, rgba(27, 118, 85, 0.08) 0%, transparent 72%)';
  return {
    backgroundColor: tokens.canvas,
    backgroundImage: ambient,
  } as unknown as ViewStyle;
}

/** 复用 V3 磨砂玻璃表面样式（bar / drawer / pill / popover） */
export function getVideoFrostedCardStyle(
  tokens: FrostedGlassTokens,
  kind: FrostedSurfaceKind = 'popover',
  isWeb: boolean = isWebEnvironment()
): ViewStyle {
  const base = getFrostedSurfaceStyle(tokens, kind, isWeb);
  if (!isWeb) {
    return {
      ...base,
      borderColor: tokens.border,
    } as ViewStyle;
  }
  const cardShadow = tokens.isDark
    ? `0 16px 38px rgba(0, 0, 0, 0.44), inset 0 1px 0 ${tokens.specular}`
    : `0 10px 28px rgba(18, 34, 27, 0.07), 0 2px 8px rgba(18, 34, 27, 0.04), inset 0 1px 0 ${tokens.specular}`;
  return {
    ...base,
    borderColor: tokens.border,
    ...(kind === 'popover' ? { boxShadow: cardShadow } : {}),
  } as unknown as ViewStyle;
}

export type CinemaGlassKind = 'bar' | 'dock' | 'pane' | 'popover' | 'pill' | 'orb';

export interface CinemaNativeBlurPolicy {
  /** Android 下是否允许开启 Dimezis BlurView 实时模糊 */
  readonly enableAndroidLiveBlur: boolean;
  /** 未启用实时硬件模糊（如 Android 90° 旋转伪横屏 / 紧凑浮钮）时的均匀烟玻通透底色 */
  readonly fallbackScrimColor: string;
}

/**
 * 影院浮层在原生端的模糊与通透策略：
 * - Android 的 Dimezis BlurView 在祖先存在 90° 旋转矩阵（伪横屏）时会按未旋转竖屏宽度截断离屏画布，
 *   造成底部控制栏前半截透明模糊、后半截出现硬切直线黑块。因此在 Android 旋转态强制关闭该实时模糊，
 *   改用从头到尾 100% 均匀通透的深烟玻 + 1px 顶部高光边，既零断层又省 GPU 带宽。
 */
export function resolveCinemaNativeBlurPolicy(params: {
  readonly platform: 'android' | 'ios' | 'web';
  readonly kind: CinemaGlassKind;
  readonly rotated: boolean;
}): CinemaNativeBlurPolicy {
  const { platform, kind, rotated } = params;
  const isCompact = kind === 'pill' || kind === 'orb';
  const enableAndroidLiveBlur =
    platform === 'android' && !rotated && !isCompact;

  let fallbackScrimColor: string;
  switch (kind) {
    case 'dock':
      fallbackScrimColor = 'rgba(14, 20, 27, 0.56)';
      break;
    case 'popover':
      fallbackScrimColor = 'rgba(14, 20, 27, 0.76)';
      break;
    case 'pane':
      fallbackScrimColor = 'rgba(13, 19, 25, 0.84)';
      break;
    case 'bar':
      fallbackScrimColor = 'rgba(10, 14, 18, 0.72)';
      break;
    case 'orb':
    case 'pill':
    default:
      fallbackScrimColor = 'rgba(14, 20, 27, 0.52)';
      break;
  }

  return {
    enableAndroidLiveBlur,
    fallbackScrimColor,
  };
}

/** 原生 iOS / Android 视频叠层晶透深冰玻实时模糊参数 */
export function getCinemaNativeBackdropProps(
  kind: CinemaGlassKind
): { readonly intensity: number; readonly tintColor: string } {
  switch (kind) {
    case 'pane':
      return { intensity: 60, tintColor: 'rgba(14, 20, 26, 0.54)' };
    case 'popover':
      return { intensity: 54, tintColor: 'rgba(16, 23, 30, 0.46)' };
    case 'dock':
      return { intensity: 48, tintColor: 'rgba(16, 23, 30, 0.34)' };
    case 'orb':
      return { intensity: 44, tintColor: 'rgba(18, 26, 34, 0.28)' };
    case 'pill':
    case 'bar':
    default:
      return { intensity: 44, tintColor: 'rgba(16, 23, 30, 0.28)' };
  }
}

/** 叠加在视频实时画面之上的大圆角晶透冰玻胶囊材质（Liquid Ice Glass · 低遮挡高折光） */
export function getCinemaGlassStyle(
  kind: CinemaGlassKind,
  isWeb: boolean = isWebEnvironment()
): ViewStyle {
  if (!isWeb) {
    switch (kind) {
      case 'bar':
        return { backgroundColor: 'rgba(10, 14, 18, 0.78)' };
      case 'dock':
        return {
          backgroundColor: 'rgba(14, 20, 26, 0.66)',
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.13)',
        };
      case 'pane':
        return { backgroundColor: 'rgba(14, 20, 26, 0.86)' };
      case 'popover':
        return {
          backgroundColor: 'rgba(14, 20, 26, 0.82)',
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.14)',
        };
      case 'orb':
        return {
          backgroundColor: 'rgba(14, 20, 26, 0.56)',
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.14)',
        };
      case 'pill':
      default:
        return {
          backgroundColor: 'rgba(14, 20, 26, 0.58)',
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.13)',
        };
    }
  }

  switch (kind) {
    case 'bar':
      return {
        backgroundImage:
          'linear-gradient(180deg, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.20) 28%, rgba(0, 0, 0, 0.66) 76%, rgba(0, 0, 0, 0.82) 100%)',
        backgroundColor: 'transparent',
      } as unknown as ViewStyle;
    case 'dock':
      return {
        backgroundImage:
          'linear-gradient(155deg, rgba(20, 28, 35, 0.56) 0%, rgba(12, 17, 22, 0.48) 58%, rgba(14, 26, 22, 0.54) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(16px) saturate(165%)',
        WebkitBackdropFilter: 'blur(16px) saturate(165%)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.12)',
        boxShadow:
          '0 14px 34px rgba(0, 0, 0, 0.36), 0 2px 8px rgba(0, 0, 0, 0.16), inset 0 1px 0 rgba(255, 255, 255, 0.15)',
      } as unknown as ViewStyle;
    case 'popover':
      return {
        backgroundImage:
          'linear-gradient(160deg, rgba(20, 28, 36, 0.76) 0%, rgba(12, 18, 24, 0.68) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(18px) saturate(170%)',
        WebkitBackdropFilter: 'blur(18px) saturate(170%)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.14)',
        boxShadow: '0 16px 38px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.16)',
      } as unknown as ViewStyle;
    case 'pane':
      return {
        backgroundImage:
          'linear-gradient(160deg, rgba(16, 22, 29, 0.82) 0%, rgba(11, 16, 21, 0.74) 60%, rgba(13, 25, 22, 0.78) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(20px) saturate(175%)',
        WebkitBackdropFilter: 'blur(20px) saturate(175%)',
        borderLeftWidth: 1,
        borderLeftColor: 'rgba(255, 255, 255, 0.12)',
        boxShadow: '-12px 0 36px rgba(0, 0, 0, 0.44), inset 1px 0 0 rgba(255, 255, 255, 0.14)',
      } as unknown as ViewStyle;
    case 'orb':
      return {
        backgroundImage:
          'radial-gradient(circle at 32% 26%, rgba(255, 255, 255, 0.16) 0%, rgba(16, 24, 31, 0.50) 58%, rgba(10, 15, 20, 0.62) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(16px) saturate(160%)',
        WebkitBackdropFilter: 'blur(16px) saturate(160%)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.14)',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.20)',
      } as unknown as ViewStyle;
    case 'pill':
    default:
      return {
        backgroundImage:
          'linear-gradient(150deg, rgba(20, 28, 35, 0.54) 0%, rgba(12, 17, 22, 0.44) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(14px) saturate(160%)',
        WebkitBackdropFilter: 'blur(14px) saturate(160%)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.12)',
        boxShadow: '0 8px 22px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
      } as unknown as ViewStyle;
  }
}

/**
 * 注入 Web 端影视磨砂微纹理、进度条悬停加粗发光、暂停球呼吸光晕与按钮微交互样式。
 * 严格不在容器自身覆写 position，避免干扰 absolute / sticky 定位。
 */
export function ensureVideoFrostedWebCss(): void {
  if (!isWebEnvironment()) return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head || doc.getElementById(VIDEO_FROSTED_CSS_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = VIDEO_FROSTED_CSS_ID;
  styleEl.textContent = `
@keyframes ltVidOrbBreath {
  0%, 100% {
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.36), 0 0 0 0 rgba(53, 211, 148, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.20);
  }
  55% {
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.42), 0 0 0 8px rgba(53, 211, 148, 0), inset 0 1px 0 rgba(255, 255, 255, 0.26);
  }
}
[data-video-frosted-grain="1"]::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  opacity: 0.032;
  z-index: 0;
  background-image: ${FROSTED_GLASS_GRAIN_DATA_URI};
}
[data-video-seg-thumb="1"] {
  transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-tx-track="1"] [data-tx-rail="1"] {
  transition: height 170ms cubic-bezier(0.22, 1.24, 0.36, 1), background-color 170ms ease;
}
[data-tx-track="1"]:hover [data-tx-rail="1"] {
  height: 5px !important;
  background-color: rgba(255, 255, 255, 0.36) !important;
}
[data-tx-track="1"] [data-tx-thumb="1"] {
  transition: transform 190ms cubic-bezier(0.22, 1.32, 0.36, 1), box-shadow 190ms ease;
}
[data-tx-track="1"]:hover [data-tx-thumb="1"] {
  transform: scale(1.26) !important;
  box-shadow: 0 0 0 4px rgba(53, 211, 148, 0.34), 0 2px 6px rgba(0, 0, 0, 0.45) !important;
}
[data-tx-orb="1"] {
  animation: ltVidOrbBreath 2.4s ease-in-out infinite;
  transition: transform 200ms cubic-bezier(0.22, 1.32, 0.36, 1), border-color 180ms ease;
}
[data-tx-orb="1"]:hover {
  transform: scale(1.07);
  border-color: rgba(111, 240, 188, 0.36) !important;
}
[data-tx-orb="1"]:active {
  transform: scale(0.91);
}
[data-tx-ctrl="1"] {
  transition: background-color 150ms ease, color 150ms ease, opacity 150ms ease, transform 180ms cubic-bezier(0.22, 1.32, 0.36, 1);
}
[data-tx-ctrl="1"]:hover {
  background-color: rgba(255, 255, 255, 0.13) !important;
  transform: translateY(-0.5px);
}
[data-tx-ctrl="1"]:active {
  transform: scale(0.90);
}
[data-tx-gear="1"] svg {
  transition: transform 280ms cubic-bezier(0.22, 1.26, 0.36, 1);
}
[data-tx-gear="1"]:hover svg {
  transform: rotate(42deg);
}
[data-tx-expand="1"] svg {
  transition: transform 200ms cubic-bezier(0.22, 1.30, 0.36, 1);
}
[data-tx-expand="1"]:hover svg {
  transform: scale(1.14);
}
[data-cinema-glass="1"] {
  transition: box-shadow 220ms ease, border-color 220ms ease, transform 210ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-cinema-glass="1"]:hover {
  border-color: rgba(255, 255, 255, 0.22) !important;
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.22) !important;
}
@media (prefers-reduced-motion: reduce) {
  [data-tx-orb="1"] {
    animation: none !important;
  }
  [data-video-seg-thumb="1"], [data-tx-rail="1"], [data-tx-thumb="1"], [data-tx-ctrl="1"], [data-tx-orb="1"], [data-tx-gear="1"] svg, [data-tx-expand="1"] svg, [data-cinema-glass="1"] {
    transition: none !important;
  }
}
`;
  doc.head.appendChild(styleEl);
}
