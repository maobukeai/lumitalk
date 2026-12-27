import { useSyncExternalStore } from 'react';
import { dawnPalette, getAppPalette, type AppSurfacePalette } from '../../../theme/tokens';
import type { UiPreset } from '../../../domain/types';

export type UiThemeMode = 'dawn' | 'obsidian';

let currentPalette = dawnPalette;
const listeners = new Set<() => void>();

export function setWebViewHostThemeMode(mode: UiThemeMode, preset: UiPreset = currentPalette.preset): void {
  const next = getAppPalette(mode === 'obsidian' ? 'obsidian' : 'dawn', preset);
  if (next === currentPalette) return;
  currentPalette = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AppSurfacePalette {
  return currentPalette;
}

export function useAppTheme(): {
  isDark: boolean;
  theme: UiThemeMode;
  palette: AppSurfacePalette;
  toggleTheme: () => void;
  setTheme: (mode: UiThemeMode) => void;
} {
  const palette = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    isDark: palette.isDark,
    theme: palette.isDark ? 'obsidian' : 'dawn',
    palette,
    toggleTheme: () => {},
    setTheme: () => {},
  };
}
