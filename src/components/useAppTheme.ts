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

  doc.documentElement.dataset.uiTheme = theme;
  doc.documentElement.dataset.uiDensity = density;

  if (!doc.getElementById(OBSIDIAN_STYLE_ID)) {
    const el = doc.createElement('style');
    el.id = OBSIDIAN_STYLE_ID;
    el.textContent = `
html[data-ui-theme="obsidian"],
html[data-ui-theme="obsidian"] body,
html[data-ui-theme="obsidian"] #root {
  background-color: #0A0B0E !important;
  color: #F3F6FA;
  color-scheme: dark;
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
/* 暗夜琉璃模式下对历史局部浅色硬编码容器与文本提供全局兜底覆盖，保证全站零刺眼白块与零低对比字 */
html[data-ui-theme="obsidian"] [data-obsidian-scope="1"] {
  background-color: #0A0B0E;
}
html[data-ui-theme="obsidian"] [style*="background-color: rgb(250, 248, 244)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(250, 247, 242)"] {
  background-color: #0A0B0E !important;
}
html[data-ui-theme="obsidian"] [style*="background-color: rgba(255, 255, 255, 0.86)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgba(255, 255, 255, 0.85)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgba(255, 255, 255, 0.88)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgba(255, 255, 255, 0.92)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgba(255, 255, 255, 0.9)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgba(255, 255, 255, 0.84)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgba(255, 255, 255, 0.78)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(255, 255, 255)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(255, 254, 252)"] {
  background-color: rgba(20, 24, 33, 0.82) !important;
  border-color: rgba(255, 255, 255, 0.11) !important;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.12) !important;
}
html[data-ui-theme="obsidian"] [style*="background-color: rgb(245, 241, 233)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(247, 244, 238)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(243, 239, 232)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(243, 236, 225)"] {
  background-color: rgba(28, 33, 45, 0.88) !important;
  border-color: rgba(255, 255, 255, 0.09) !important;
}
html[data-ui-theme="obsidian"] [style*="color: rgb(27, 33, 30)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(31, 38, 34)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(36, 33, 30)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(23, 39, 32)"] {
  color: #F3F6FA !important;
}
html[data-ui-theme="obsidian"] [style*="color: rgb(92, 102, 97)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(102, 112, 106)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(110, 102, 94)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(74, 84, 79)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(78, 88, 82)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(82, 91, 85)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(58, 67, 62)"] {
  color: #A6B2C0 !important;
}
html[data-ui-theme="obsidian"] [style*="color: rgb(25, 94, 71)"],
html[data-ui-theme="obsidian"] [style*="color: rgb(30, 90, 67)"] {
  color: #4CE0A8 !important;
}
html[data-ui-theme="obsidian"] [style*="background-color: rgb(232, 244, 239)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(234, 244, 238)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(232, 242, 237)"] {
  background-color: rgba(76, 224, 168, 0.14) !important;
}
html[data-ui-theme="obsidian"] [style*="background-color: rgb(255, 242, 230)"],
html[data-ui-theme="obsidian"] [style*="background-color: rgb(251, 240, 232)"] {
  background-color: rgba(255, 138, 76, 0.16) !important;
}
html[data-ui-theme="obsidian"] input,
html[data-ui-theme="obsidian"] textarea {
  color: #F3F6FA !important;
}
/* 液态玻璃悬停微抬与 24 栏焦点弹性过渡 */
[data-liquid-pill="1"] {
  transition: transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.24s ease, background-color 0.24s ease;
}
[data-grid24-card="1"] {
  transition: flex-grow 0.42s cubic-bezier(0.22, 1, 0.36, 1), transform 0.32s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.32s ease, border-color 0.28s ease;
}
@media (prefers-reduced-motion: reduce) {
  [data-liquid-pill="1"],
  [data-grid24-card="1"] {
    transition: none !important;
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
