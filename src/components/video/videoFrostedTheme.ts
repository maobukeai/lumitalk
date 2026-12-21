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
const VIDEO_FROSTED_CSS_ID = 'lumitalk-video-frosted-css-v3';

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

/** 叠加在视频实时画面之上的大圆角晶透磨砂玻璃胶囊材质（Apple TV+ / visionOS 风格） */
export function getCinemaGlassStyle(
  kind: CinemaGlassKind,
  isWeb: boolean = isWebEnvironment()
): ViewStyle {
  if (!isWeb) {
    switch (kind) {
      case 'bar':
        return { backgroundColor: 'rgba(10, 14, 18, 0.90)' };
      case 'dock':
        return {
          backgroundColor: 'rgba(16, 22, 28, 0.92)',
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.18)',
        };
      case 'pane':
        return { backgroundColor: 'rgba(15, 20, 25, 0.96)' };
      case 'popover':
        return {
          backgroundColor: 'rgba(17, 23, 29, 0.95)',
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.18)',
        };
      case 'orb':
        return {
          backgroundColor: 'rgba(16, 23, 29, 0.88)',
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.22)',
        };
      case 'pill':
      default:
        return {
          backgroundColor: 'rgba(16, 23, 29, 0.90)',
          borderWidth: 1,
          borderColor: 'rgba(255, 255, 255, 0.18)',
        };
    }
  }

  switch (kind) {
    case 'bar':
      return {
        backgroundImage:
          'linear-gradient(180deg, rgba(0, 0, 0, 0) 0%, rgba(0, 0, 0, 0.24) 26%, rgba(0, 0, 0, 0.74) 74%, rgba(0, 0, 0, 0.88) 100%)',
        backgroundColor: 'transparent',
      } as unknown as ViewStyle;
    case 'dock':
      return {
        backgroundImage:
          'linear-gradient(155deg, rgba(28, 36, 42, 0.56) 0%, rgba(15, 20, 25, 0.48) 55%, rgba(18, 34, 29, 0.54) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(30px) saturate(210%)',
        WebkitBackdropFilter: 'blur(30px) saturate(210%)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.20)',
        boxShadow: '0 12px 34px rgba(0, 0, 0, 0.36), inset 0 1.2px 0 rgba(255, 255, 255, 0.30)',
      } as unknown as ViewStyle;
    case 'popover':
      return {
        backgroundImage:
          'linear-gradient(160deg, rgba(30, 39, 46, 0.74) 0%, rgba(16, 21, 26, 0.68) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(32px) saturate(210%)',
        WebkitBackdropFilter: 'blur(32px) saturate(210%)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.20)',
        boxShadow: '0 18px 42px rgba(0, 0, 0, 0.40), inset 0 1.2px 0 rgba(255, 255, 255, 0.30)',
      } as unknown as ViewStyle;
    case 'pane':
      return {
        backgroundImage:
          'linear-gradient(160deg, rgba(22, 28, 33, 0.82) 0%, rgba(13, 17, 21, 0.74) 60%, rgba(14, 27, 23, 0.80) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(34px) saturate(205%)',
        WebkitBackdropFilter: 'blur(34px) saturate(205%)',
        borderLeftWidth: 1,
        borderLeftColor: 'rgba(255, 255, 255, 0.16)',
        boxShadow: '-14px 0 40px rgba(0, 0, 0, 0.46), inset 1px 0 0 rgba(255, 255, 255, 0.22)',
      } as unknown as ViewStyle;
    case 'orb':
      return {
        backgroundImage:
          'radial-gradient(circle at 30% 24%, rgba(255, 255, 255, 0.28) 0%, rgba(24, 32, 38, 0.48) 60%, rgba(12, 17, 22, 0.56) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(24px) saturate(200%)',
        WebkitBackdropFilter: 'blur(24px) saturate(200%)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.22)',
        boxShadow: '0 14px 36px rgba(0, 0, 0, 0.36), inset 0 1.5px 0 rgba(255, 255, 255, 0.34)',
      } as unknown as ViewStyle;
    case 'pill':
    default:
      return {
        backgroundImage:
          'linear-gradient(155deg, rgba(28, 36, 42, 0.58) 0%, rgba(16, 21, 26, 0.48) 100%)',
        backgroundColor: 'transparent',
        backdropFilter: 'blur(26px) saturate(200%)',
        WebkitBackdropFilter: 'blur(26px) saturate(200%)',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.20)',
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.30)',
      } as unknown as ViewStyle;
  }
}

/**
 * 注入 Web 端影视磨砂微纹理、腾讯/爱奇艺进度条悬停加粗、按钮微交互与隐藏横向滚动条样式。
 * 严格不在容器自身覆写 position，避免干扰 absolute / sticky 定位。
 */
export function ensureVideoFrostedWebCss(): void {
  if (!isWebEnvironment()) return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.head || doc.getElementById(VIDEO_FROSTED_CSS_ID)) return;
  const styleEl = doc.createElement('style');
  styleEl.id = VIDEO_FROSTED_CSS_ID;
  styleEl.textContent = `
[data-video-frosted-grain="1"]::before {
  content: "";
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  opacity: 0.038;
  z-index: 0;
  background-image: ${FROSTED_GLASS_GRAIN_DATA_URI};
}
[data-video-seg-thumb="1"] {
  transition: transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-tx-ctrl="1"] {
  transition: background-color 140ms ease, color 140ms ease, opacity 140ms ease;
}
[data-tx-ctrl="1"]:hover {
  background-color: rgba(255, 255, 255, 0.12) !important;
}
[data-tx-rail="1"] {
  transition: height 150ms cubic-bezier(0.22, 1, 0.36, 1);
}
[data-tx-track="1"]:hover [data-tx-rail="1"] {
  height: 5.5px !important;
}
[data-video-frame-rim="1"]::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.26), inset 0 0 0 1px rgba(255, 255, 255, 0.12);
  z-index: 45;
}
[data-tx-thumb="1"] {
  transition: transform 140ms ease, opacity 140ms ease;
}
[data-tx-track="1"]:hover [data-tx-thumb="1"] {
  transform: scale(1.18);
  opacity: 1 !important;
}
[data-video-no-scrollbar="1"] {
  scrollbar-width: none;
  -ms-overflow-style: none;
}
[data-video-no-scrollbar="1"]::-webkit-scrollbar {
  display: none;
}
@media (prefers-reduced-motion: reduce) {
  [data-video-seg-thumb="1"], [data-tx-rail="1"], [data-tx-thumb="1"] {
    transition: none !important;
  }
}
`;
  doc.head.appendChild(styleEl);
}
