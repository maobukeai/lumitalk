import type { UiPreset } from '../../domain/types';

// 由深水、球心、浪花到高光。仅替换原画中的青绿色，不改变暖色光源和透明度。
export const orbStops = {
  classic: ['#00565E', '#067D84', '#4AC1C2', '#A2EEDD', '#F4FFF9'],
  iris: ['#382185', '#6942C4', '#8C87F5', '#ACCFFF', '#FBF6FF'],
  mint: ['#035F69', '#038D86', '#2BBFA3', '#86F3D2', '#EDFFF4'],
  sky: ['#163484', '#2862C9', '#41AEF6', '#9FE0FF', '#F5FDFF'],
  coral: ['#8C1B4C', '#BE355E', '#FA7087', '#FFBAA7', '#FFF6EF'],
  twilight: ['#191954', '#38398F', '#7476DC', '#BBBFFF', '#FAFAFF'],
} as const satisfies Record<UiPreset, readonly string[]>;

const cache = new Map<UiPreset, Map<string, string>>();

// Canvas 只为每个新色值计算一次，不在每一帧重复做颜色插值。
export function orbInk(preset: UiPreset, original: string): string {
  if (preset === 'classic') return original;
  let colors = cache.get(preset);
  if (!colors) {
    colors = new Map();
    cache.set(preset, colors);
  }
  const cached = colors.get(original);
  if (cached) return cached;
  const stops = orbStops[preset];
  const rgb = Number.parseInt(original.slice(1, 7), 16);
  const lightness = ((rgb >> 16) * 0.22 + ((rgb >> 8) & 255) * 0.57 + (rgb & 255) * 0.21);
  const position = Math.min(4, Math.max(0, (lightness - 51) / 51));
  const left = Math.min(Math.floor(position), 3);
  const start = Number.parseInt(stops[left]!.slice(1), 16);
  const end = Number.parseInt(stops[left + 1]!.slice(1), 16);
  let result = '#';
  for (const shift of [16, 8, 0]) {
    const a = (start >> shift) & 255;
    const b = (end >> shift) & 255;
    result += Math.round(a + (b - a) * (position - left)).toString(16).padStart(2, '0');
  }
  result += original.slice(7);
  colors.set(original, result);
  return result;
}
