import {
  COMIC_ATMOSPHERE_PRESETS,
  type ComicAtmospherePresetKey,
} from './frostedGlass';
import type { ComicCanvasTheme } from './comicManifest';

export interface PillarDragResult {
  readonly value: number;
  /** 顶部/底部超拉时的橡皮筋位移（px，向上拉为负、向下拉为正，范围 -7..7） */
  readonly rubberBandY: number;
  /** 顶部/底部超拉时的纵横弹性缩放增量（0..0.045） */
  readonly stretchRatio: number;
}

/**
 * 将指针相对光柱顶部的纵坐标 `localY`（0 在顶，height 在底）换算为数值 + 苹果控制中心式边界橡皮筋形变。
 */
export function computePillarDragFromY(
  localY: number,
  height: number,
  min: number,
  max: number
): PillarDragResult {
  const safeHeight = Math.max(1, height);
  const rawRatio = (safeHeight - localY) / safeHeight;
  const clampedRatio = Math.max(0, Math.min(1, rawRatio));
  const value = Math.round(min + clampedRatio * (max - min));

  if (rawRatio > 1) {
    const overPx = Math.min(80, (rawRatio - 1) * safeHeight);
    const damped = Math.min(7, overPx * 0.14);
    return {
      value: max,
      rubberBandY: -Number(damped.toFixed(2)),
      stretchRatio: Number(Math.min(0.045, damped * 0.0065).toFixed(4)),
    };
  }
  if (rawRatio < 0) {
    const overPx = Math.min(80, -rawRatio * safeHeight);
    const damped = Math.min(7, overPx * 0.14);
    return {
      value: min,
      rubberBandY: Number(damped.toFixed(2)),
      stretchRatio: Number(Math.min(0.045, damped * 0.0065).toFixed(4)),
    };
  }
  return { value, rubberBandY: 0, stretchRatio: 0 };
}

/** 计算光柱液面填充百分比（0..100） */
export function computePillarFillPercent(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  const ratio = (value - min) / (max - min);
  return Math.max(0, Math.min(100, Math.round(ratio * 1000) / 10));
}

/** 根据当前亮度与护眼值匹配对应的场景氛围预设（容差 ±2%） */
export function resolveActiveAtmosphereKey(
  canvasTheme: ComicCanvasTheme,
  brightness: number,
  eyeCare: number
): ComicAtmospherePresetKey | null {
  for (const key of ['day', 'warm', 'night'] as const) {
    const preset = COMIC_ATMOSPHERE_PRESETS[key];
    if (
      preset.canvasTheme === canvasTheme &&
      Math.abs(brightness - preset.brightness) <= 2 &&
      Math.abs(eyeCare - preset.eyeCare) <= 2
    ) {
      return key;
    }
  }
  return null;
}
