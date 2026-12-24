import { useSyncExternalStore } from 'react';
import { dawnPalette, obsidianPalette, type AppSurfacePalette } from '../../../theme/tokens';

export type UiThemeMode = 'dawn' | 'obsidian';

let currentThemeMode: UiThemeMode = 'dawn';
const listeners = new Set<() => void>();

export function setWebViewHostThemeMode(mode: UiThemeMode): void {
  const next: UiThemeMode = mode === 'obsidian' ? 'obsidian' : 'dawn';
  if (next === currentThemeMode) return;
  currentThemeMode = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): UiThemeMode {
  return currentThemeMode;
}

export function useAppTheme(): {
  isDark: boolean;
  theme: UiThemeMode;
  palette: AppSurfacePalette;
  toggleTheme: () => void;
  setTheme: (mode: UiThemeMode) => void;
} {
  const mode = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const isDark = mode === 'obsidian';
  return {
    isDark,
    theme: mode,
    palette: isDark ? obsidianPalette : dawnPalette,
    toggleTheme: () => {},
    setTheme: () => {},
  };
}
