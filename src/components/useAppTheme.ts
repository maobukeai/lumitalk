import { useEffect, useMemo } from 'react';
import { Platform } from 'react-native';
import type { UiDensityMode, UiThemeMode } from '../domain/types';
import { useAppStore } from '../state/useAppStore';
import {
  getAppPalette,
  resolveDensitySpacing,
  type AppSurfacePalette,
  type DensitySpacingProfile,
} from '../theme/tokens';

const OBSIDIAN_STYLE_ID = 'lumitalk-obsidian-glass-theme-css';

/**
 * 在 Web / Tauri 环境下同步根节点的 `data-ui-theme` 与 `data-ui-density`，
 * 并按需挂载暗夜琉璃（Obsidian Glass）全局氛围背景与液态玻璃细节样式。
 * 切回「朝霞宣纸」时立即移除 `data-ui-theme="obsidian"`，零样式残留。
 */
export function syncWebUiThemeDocument(
  theme: UiThemeMode,
  density: UiDensityMode,
): void {
  if (Platform.OS !== 'web') return;
  const doc = (globalThis as { document?: Document }).document;
  if (!doc || !doc.documentElement || !doc.head) return;

  const data = doc.documentElement.dataset;
  if (data.uiTheme !== theme) data.uiTheme = theme;
  if (data.uiDensity !== density) data.uiDensity = density;

  if (!doc.getElementById(OBSIDIAN_STYLE_ID)) {
    const el = doc.createElement('style');
    el.id = OBSIDIAN_STYLE_ID;
    el.textContent = `
html[data-ui-theme="dawn"] {
  color-scheme: light;
  --focus-ring: #17674d;
}
html[data-ui-theme="obsidian"],
html[data-ui-theme="obsidian"] body,
html[data-ui-theme="obsidian"] #root {
  background-color: #0A0B0E !important;
  color: #F3F6FA;
  color-scheme: dark;
  --focus-ring: #5ce0ae;
}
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
  color: #F3F6FA;
  caret-color: #4CE0A8;
}
html[data-ui-theme="obsidian"] input::placeholder,
html[data-ui-theme="obsidian"] textarea::placeholder {
  color: #7F8C9B;
}
/* 全局优雅键盘焦点环、液态玻璃卡片悬停微抬与 24 栏焦点弹性过渡 */
html, body {
  transition: background-color 0.28s ease;
}
html[data-ui-theme] :is(button, a, input, textarea, select, [tabindex="0"], [role=button], [role=tab], [role=switch], [role=radio], [role=checkbox], [role=link], [role=slider]):focus-visible:not(:is(.lt-thought-input-shell, [data-lt-note-shell], [data-lt-ask-shell], [data-lt-search="field"]) :is(input, textarea)) {
  outline: 2px solid var(--focus-ring) !important;
  outline-offset: -2px;
  scroll-margin-block: 12px;
}
html[data-ui-theme] :is([data-lt-search="field"], [data-lt-ask-shell], [data-lt-note-shell]):focus-within {
  outline: 2px solid var(--focus-ring);
  outline-offset: -2px;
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
  const density = useAppStore((s) => s.uiDensity);
  const setTheme = useAppStore((s) => s.setUiTheme);
  const toggleTheme = useAppStore((s) => s.toggleUiTheme);
  const setDensity = useAppStore((s) => s.setUiDensity);

  useEffect(() => {
    syncWebUiThemeDocument(theme, density);
  }, [theme, density]);

  const palette = useMemo(() => getAppPalette(theme), [theme]);
  const spacingProfile = useMemo(() => resolveDensitySpacing(density), [density]);

  return {
    theme,
    isDark: palette.isDark,
    density,
    palette,
    spacingProfile,
    setTheme,
    toggleTheme,
    setDensity,
  };
}
