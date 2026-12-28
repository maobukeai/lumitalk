import { createContext, useMemo } from 'react';
import { Platform } from 'react-native';
import type { UiDensityMode, UiPreset, UiThemeMode } from '../domain/types';
import { iconFor } from '../theme/presets';
import { useAppStore } from '../state/useAppStore';
import {
  getAppPalette,
  resolveDensitySpacing,
  type AppSurfacePalette,
  type DensitySpacingProfile,
} from '../theme/tokens';

// 预览页只需临时更改系统和手机预览框的状态栏。退出时不写入偏好。
export const AppearanceStatusPreview = createContext<(dark?: boolean) => void>(() => {});

const OBSIDIAN_STYLE_ID = 'lumitalk-obsidian-glass-theme-css';

/** 只在根布局同步，页面里的临时试色不会改动全局偏好。 */
export function syncWebUiThemeDocument(
  theme: UiThemeMode,
  density: UiDensityMode,
  preset: UiPreset = 'classic',
): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.documentElement || !doc.head) return;

  const data = doc.documentElement.dataset;
  if (data.uiTheme !== theme) data.uiTheme = theme;
  if (data.uiDensity !== density) data.uiDensity = density;
  if (data.uiPreset !== preset) data.uiPreset = preset;
  const palette = getAppPalette(theme, preset);
  const root = doc.documentElement.style;
  root.setProperty('--focus-ring', palette.pine);
  root.setProperty('--qy-canvas', palette.canvas);
  doc.head.querySelector('meta[name="theme-color"]')?.setAttribute('content', palette.canvas);
  root.setProperty('--qy-ink', palette.ink);
  root.setProperty('--qy-muted', palette.muted);

  if (!doc.getElementById(OBSIDIAN_STYLE_ID)) {
    const el = doc.createElement('style');
    el.id = OBSIDIAN_STYLE_ID;
    el.textContent = `
html[data-ui-theme], html[data-ui-theme] body, html[data-ui-theme] #root {
  background-color: var(--qy-canvas);
  color: var(--qy-ink);
}
html[data-ui-theme="dawn"] { color-scheme: light; }
html[data-ui-theme="obsidian"] { color-scheme: dark; }
html[data-ui-theme="obsidian"] ::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
html[data-ui-theme="obsidian"] ::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.16);
  border-radius: 999px;
}
html[data-ui-theme="obsidian"] ::-webkit-scrollbar-track {
  background: transparent;
}
html[data-ui-theme="obsidian"] input,
html[data-ui-theme="obsidian"] textarea {
  color: var(--qy-ink);
  caret-color: var(--focus-ring);
}
html[data-ui-theme="obsidian"] input::placeholder,
html[data-ui-theme="obsidian"] textarea::placeholder {
  color: var(--qy-muted);
}
/* 全局优雅键盘焦点环、液态玻璃卡片悬停微抬与 24 栏焦点弹性过渡 */
html, body {
  transition: background-color 0.28s ease;
}
html[data-ui-theme] :is(button, a, input, textarea, select, [tabindex="0"], [role=button], [role=tab], [role=switch], [role=radio], [role=checkbox], [role=link], [role=slider]):focus-visible:not(:is(.lt-thought-input-shell, [data-lt-note-shell], [data-lt-ask-shell], [data-lt-search="field"], [data-search-shell]) :is(input, textarea)) {
  outline: 2px solid var(--focus-ring) !important;
  outline-offset: -2px;
  scroll-margin-block: 12px;
}
html[data-ui-theme] :is([data-lt-search="field"], [data-lt-ask-shell], [data-lt-note-shell]):focus-within {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
}
html[data-ui-theme] [data-search-shell] :is(input, textarea),
html[data-ui-theme] [data-search-shell] :is(input, textarea):focus,
html[data-ui-theme] [data-search-shell] :is(input, textarea):focus-visible {
  outline: none !important;
  box-shadow: none !important;
}
html[data-ui-theme] [data-search-shell]:focus-within {
  border-color: var(--focus-ring) !important;
}
@media (hover: none) and (pointer: coarse) {
  /* Prevent automatic form zoom from pushing a focused field outside its sheet. */
  html[data-ui-theme] :is(input:not([type=range]), textarea):focus {
    font-size: max(16px, 1rem) !important;
  }
}
[data-liquid-pill="1"] {
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.24s ease, background-color 0.24s ease;
}
[data-card-lift="1"] {
  transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.26s ease, border-color 0.22s ease, background-color 0.22s ease;
}
@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {
  [data-card-lift="1"]:hover {
    transform: translateY(-2px);
  }
  html[data-ui-theme="obsidian"] [data-card-lift="1"]:hover {
    border-color: rgba(255, 255, 255, 0.20) !important;
    box-shadow: 0 14px 34px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.20) !important;
  }
}
[data-grid24-card="1"] {
  transition: flex-grow 0.42s cubic-bezier(0.22, 1, 0.36, 1), transform 0.32s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.32s ease, border-color 0.28s ease;
}
@media (prefers-reduced-motion: reduce) {
  html, body, html[data-ui-theme] :is([role=button], [role=switch], [role=tab], [data-liquid-pill="1"], [data-card-lift="1"], [data-grid24-card="1"]) {
    transition: none !important;
    animation: none !important;
    scroll-behavior: auto !important;
  }
}
`;
    doc.head.appendChild(el);
  }
}

export interface AppThemeContextValue {
  theme: UiThemeMode;
  preset: UiPreset;
  icon: UiPreset;
  isDark: boolean;
  density: UiDensityMode;
  palette: AppSurfacePalette;
  spacingProfile: DensitySpacingProfile;
  setTheme: (theme: UiThemeMode) => Promise<void>;
  toggleTheme: () => Promise<void>;
  setDensity: (density: UiDensityMode) => Promise<void>;
}

export function useAppTheme(): AppThemeContextValue {
  const theme = useAppStore((s) => s.uiTheme);
  const preset = useAppStore((s) => s.uiPreset);
  const icon = useAppStore((s) => iconFor(s.uiPreset, s.uiIcon));
  const density = useAppStore((s) => s.uiDensity);
  const setTheme = useAppStore((s) => s.setUiTheme);
  const toggleTheme = useAppStore((s) => s.toggleUiTheme);
  const setDensity = useAppStore((s) => s.setUiDensity);

  const palette = getAppPalette(theme, preset);
  const spacingProfile = useMemo(() => resolveDensitySpacing(density), [density]);

  return {
    theme,
    preset,
    icon,
    isDark: palette.isDark,
    density,
    palette,
    spacingProfile,
    setTheme,
    toggleTheme,
    setDensity,
  };
}
