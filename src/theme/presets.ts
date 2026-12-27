import type { UiIcon, UiPreset } from '../domain/types';
import data from './presetData.json';

interface StyleSpec {
  name: string;
  iconName: string;
  corners: { card: number; button: number; navigation: number };
  canvas: string;
  ink: string;
  muted: string;
  primary: string;
  deep: string;
  soft: string;
  warm: string;
  warmText: string;
  warmSoft: string;
  light: string;
  ribbon: string;
  night: { canvas: string; surface: string; raised: string; primary: string; warm: string };
}

// 这里的主色都可以直接承载白字。深色模式使用独立的强调色，避免暗底上的低对比度。
export const presets: Record<UiPreset, StyleSpec> = data;

export function iconFor(preset: UiPreset, icon: UiIcon): UiPreset {
  return icon === 'auto' ? preset : icon;
}

/** 只用于上面的六位十六进制色值，供 RN、SVG 和 Web 共用。 */
export function tint(hex: string, opacity: number) {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${opacity})`;
}
