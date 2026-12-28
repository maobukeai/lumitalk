/**
 * 影视 / 短剧播放器全端手势纯函数状态引擎（零 React Native / DOM 依赖，支持 100% 单测）。
 * 覆盖：
 * 1. 90° 顺时针伪横屏坐标还原（确保竖握全屏下横滑进度、左亮度、右音量方向 100% 准确）
 * 2. 24dp 系统边缘防误触（不与返回手势 / 下拉状态栏 / 底部手势条冲突）
 * 3. 互斥手势方向判定（横滑进度 / 左半屏亮度 / 右半屏音量）
 * 4. 自适应横滑进度灵敏度 + 上滑取消区
 * 5. 长按倍速不松手左右滑切换档位（1.5x / 2.0x / 3.0x）
 * 6. 左右双击 ±10s / 中央双击播停分区
 * 7. 双指捏合缩放画面（contain <-> cover）
 * 8. PC 鼠标滚轮音量与 Shift+滚轮精准进度微调
 */

import { computeLongPressBoostRate } from './videoPlaybackTuning';

export const GESTURE_EDGE_GUARD_PX = 24;
export const GESTURE_DRAG_THRESHOLD_PX = 12;
export const GESTURE_DIRECTION_RATIO = 1.25;
export const GESTURE_DOUBLE_TAP_WINDOW_MS = 220;
export const GESTURE_DOUBLE_TAP_BURST_MS = 520;
export const GESTURE_DOUBLE_TAP_SEEK_SEC = 10;
export const GESTURE_SEEK_CANCEL_UP_PX = 68;
export const GESTURE_LONG_PRESS_MOVE_LIMIT_PX = 10;
export const GESTURE_PINCH_EXPAND_RATIO = 1.12;
export const GESTURE_PINCH_SHRINK_RATIO = 0.88;
export const GESTURE_WHEEL_VOLUME_STEP = 0.05;
export const GESTURE_WHEEL_SEEK_STEP_SEC = 5;

/** 即使主线程繁忙、定时器延后，或暂停时不允许倍速，长按松手也不能补发点击。 */
export function isPlayerTap(
  dx: number, dy: number, elapsedMs: number, longPressMs: number
): boolean {
  return elapsedMs >= 0 && elapsedMs < longPressMs &&
    Math.max(Math.abs(dx), Math.abs(dy)) <= GESTURE_LONG_PRESS_MOVE_LIMIT_PX;
}

export type DragGestureKind = 'seek' | 'brightness' | 'volume';
export type DoubleTapZone = 'rewind' | 'toggle' | 'forward';
export type BoostSlideRate = 1.5 | 2 | 3;

export interface LogicalDelta {
  /** 逻辑水平位移（向右为正，用于快进/快退与长按左右切档） */
  dx: number;
  /** 逻辑垂直位移（向下为正，向上滑动时为负值） */
  dy: number;
}

/**
 * 将屏幕物理位移 (dx, dy) 映射到播放器画布逻辑坐标系。
 * 当 rotateCanvas = true（竖握手机顺时针旋转 90° 伪横屏）时：
 * - 画布向右(+X) = 物理屏幕向下(+Y)
 * - 画布向下(+Y) = 物理屏幕向左(-X)
 */
export function mapDeltaToLogical(dx: number, dy: number, rotated: boolean): LogicalDelta {
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  if (!rotated) {
    return { dx: safeDx, dy: safeDy };
  }
  return { dx: safeDy, dy: -safeDx };
}

/**
 * 检测触点是否位于容器四边防误触安全区（24dp）内，避免和系统返回、下拉状态栏、底部手势条冲突。
 */
export function isInSystemEdgeGuard(params: {
  x: number;
  y: number;
  width: number;
  height: number;
  guardPx?: number;
}): boolean {
  const { x, y, width, height, guardPx = GESTURE_EDGE_GUARD_PX } = params;
  if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) {
    return false;
  }
  const safeGuardX = Math.min(guardPx, width * 0.14);
  const safeGuardY = Math.min(guardPx, height * 0.16);
  return (
    x < safeGuardX ||
    x > width - safeGuardX ||
    y < safeGuardY ||
    y > height - safeGuardY
  );
}

/**
 * 根据逻辑起手位置 (startX / width) 和逻辑位移 (dx, dy) 判定锁定哪一种滑动手势。
 * - 水平位移超阈值且占主导 -> 'seek'（直播不支持进度拖动时返回 null）
 * - 垂直位移超阈值且占主导：
 *   - 起点在左 45% -> 'brightness'
 *   - 起点在右 45% -> 'volume'
 *   - 中间 10% 隔离带 -> null（防误触）
 */
export function classifyDragGesture(params: {
  startX: number;
  width: number;
  dx: number;
  dy: number;
  isLive?: boolean;
  allowBrightness?: boolean;
  allowVolume?: boolean;
  thresholdPx?: number;
}): DragGestureKind | null {
  const {
    startX,
    width,
    dx,
    dy,
    isLive = false,
    allowBrightness = true,
    allowVolume = true,
    thresholdPx = GESTURE_DRAG_THRESHOLD_PX,
  } = params;
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);

  if (absX >= thresholdPx && absX > absY * GESTURE_DIRECTION_RATIO) {
    return isLive ? null : 'seek';
  }
  if (absY >= thresholdPx && absY > absX * GESTURE_DIRECTION_RATIO) {
    if (width <= 0) return null;
    const ratioX = Math.max(0, Math.min(1, startX / width));
    if (ratioX <= 0.45 && allowBrightness) return 'brightness';
    if (ratioX >= 0.55 && allowVolume) return 'volume';
  }
  return null;
}

/**
 * 自适应横滑进度换算：
 * - 短视频（< 3 分钟）：滑满一整屏跨度约 45s–90s，手感细腻；
 * - 常规剧集/电影：滑满一整屏跨度上限 180s（3 分钟），大跨度拖得动又不飘；
 * - 同时检测是否向上滑超过取消阈值（默认 68px），支持「上滑松手取消跳转」。
 */
export function computeSeekPreviewFromDrag(params: {
  startSec: number;
  durationSec: number;
  logicalDx: number;
  logicalDy: number;
  stageWidth: number;
}): {
  targetSec: number;
  deltaSec: number;
  cancelled: boolean;
} {
  const { startSec, durationSec, logicalDx, logicalDy, stageWidth } = params;
  const safeDur = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const safeStart = Math.max(0, Math.min(safeDur, Number.isFinite(startSec) ? startSec : 0));
  const safeW = Math.max(160, Number.isFinite(stageWidth) ? stageWidth : 360);

  if (safeDur <= 0) {
    return { targetSec: 0, deltaSec: 0, cancelled: false };
  }

  const fullWidthSpanSec = Math.min(safeDur, Math.max(45, Math.min(180, safeDur * 0.25)));
  const rawDelta = (logicalDx / safeW) * fullWidthSpanSec;
  const targetSec = Math.max(0, Math.min(safeDur, safeStart + rawDelta));
  const deltaSec = targetSec - safeStart;
  const cancelled = logicalDy <= -GESTURE_SEEK_CANCEL_UP_PX;

  return {
    // Keep sub-second precision for a continuous playhead on short clips.
    targetSec,
    deltaSec,
    cancelled,
  };
}

/**
 * 将垂直拖动（逻辑上滑 dy < 0 为增加）映射为 [min, max] 标量（音量 0..1 / 亮度 0.05..1）。
 * 滑动约 62% 的画布高度即可走完整个 0–100% 行程，手机小窗和全屏均顺手。
 */
export function computeLevelFromVerticalDrag(params: {
  startLevel: number;
  logicalDy: number;
  stageHeight: number;
  min?: number;
  max?: number;
}): number {
  const { startLevel, logicalDy, stageHeight, min = 0, max = 1 } = params;
  const safeStart = Number.isFinite(startLevel) ? startLevel : max;
  const travelPx = Math.max(110, (Number.isFinite(stageHeight) ? stageHeight : 220) * 0.62);
  const span = Math.max(0.01, max - min);
  const next = safeStart + (-logicalDy / travelPx) * span;
  const clamped = Math.max(min, Math.min(max, next));
  return Math.round(clamped * 100) / 100;
}

/**
 * 长按倍速状态下，不松手左右微滑即时切档：
 * - 左滑超过 42px -> 1.5x（轻加速精看）
 * - 居中 [-42px, +42px] -> 默认长按档（常规 2.0x，若原速已 2.0x 则 3.0x）
 * - 右滑超过 42px -> 3.0x（极速跳过）
 */
export function resolveLongPressBoostRateFromSlide(params: {
  normalRate: number;
  logicalDx: number;
  slideStepPx?: number;
}): BoostSlideRate {
  const { normalRate, logicalDx, slideStepPx = 42 } = params;
  if (logicalDx <= -slideStepPx) return 1.5;
  if (logicalDx >= slideStepPx) return 3;
  const base = computeLongPressBoostRate(normalRate);
  return base >= 3 ? 3 : 2;
}

/**
 * 双击三分区域判定：
 * - 左 30% -> 快退 10s
 * - 中 40% -> 播放/暂停
 * - 右 30% -> 快进 10s
 * （直播模式无进度条，任意位置双击均为播停）
 */
export function resolveDoubleTapZone(params: {
  x: number;
  width: number;
  isLive?: boolean;
}): DoubleTapZone {
  const { x, width, isLive = false } = params;
  if (isLive || width <= 0 || !Number.isFinite(x)) return 'toggle';
  const ratio = Math.max(0, Math.min(1, x / width));
  if (ratio < 0.3) return 'rewind';
  if (ratio > 0.7) return 'forward';
  return 'toggle';
}

/**
 * 双指捏合缩放手势判定：
 * - 间距放大 >= 1.12 倍 -> 'cover'（铺满消除黑边）
 * - 间距缩小 <= 0.88 倍 -> 'contain'（恢复完整原画比例）
 */
export function resolvePinchAspectMode(
  initialDistance: number,
  currentDistance: number
): 'cover' | 'contain' | null {
  if (
    !Number.isFinite(initialDistance) ||
    !Number.isFinite(currentDistance) ||
    initialDistance <= 12
  ) {
    return null;
  }
  const scale = currentDistance / initialDistance;
  if (scale >= GESTURE_PINCH_EXPAND_RATIO) return 'cover';
  if (scale <= GESTURE_PINCH_SHRINK_RATIO) return 'contain';
  return null;
}

/**
 * 计算两点欧氏距离（双指捏合用）。
 */
export function computeTouchDistance(
  p1: { pageX: number; pageY: number },
  p2: { pageX: number; pageY: number }
): number {
  return Math.hypot(p2.pageX - p1.pageX, p2.pageY - p1.pageY);
}

/**
 * PC 端鼠标滚轮音量调节：
 * - 向上滚动（deltaY < 0）增加 5% 音量；向下滚动（deltaY > 0）降低 5% 音量。
 */
export function computeWheelVolume(
  currentVolume: number,
  deltaY: number,
  step: number = GESTURE_WHEEL_VOLUME_STEP
): number {
  const safeVol = Number.isFinite(currentVolume) ? Math.max(0, Math.min(1, currentVolume)) : 1;
  if (!Number.isFinite(deltaY) || deltaY === 0) return safeVol;
  const dir = deltaY < 0 ? 1 : -1;
  const next = Math.max(0, Math.min(1, safeVol + dir * step));
  return Math.round(next * 100) / 100;
}

/**
 * PC 端 Shift+滚轮 / 触控板横向双指滑精准进度微调（±5s）。
 */
export function computeWheelSeekTarget(params: {
  currentSec: number;
  durationSec: number;
  delta: number;
  stepSec?: number;
}): number {
  const { currentSec, durationSec, delta, stepSec = GESTURE_WHEEL_SEEK_STEP_SEC } = params;
  if (!Number.isFinite(durationSec) || durationSec <= 0 || !Number.isFinite(delta) || delta === 0) {
    return Math.max(0, Number.isFinite(currentSec) ? currentSec : 0);
  }
  const dir = delta > 0 ? 1 : -1;
  return Math.max(0, Math.min(durationSec, (Number.isFinite(currentSec) ? currentSec : 0) + dir * stepSec));
}

export const MIN_WINDOW_BRIGHTNESS = 0.08;
export const MAX_WINDOW_BRIGHTNESS = 1.0;

/**
 * 将亮度值（0.08..1.0）转换为纯软件柔光暗幕透明度（供 Web 端及旧二进制平滑降级使用）。
 */
export function computeSoftwareDimmerOpacity(brightness: number): number {
  const clamped = Math.max(MIN_WINDOW_BRIGHTNESS, Math.min(MAX_WINDOW_BRIGHTNESS, brightness));
  const raw = (1 - clamped) * 0.72;
  return Math.max(0, Math.min(0.68, Math.round(raw * 1000) / 1000));
}

/**
 * 判定当前是否应当渲染纯软件黑色暗幕调光层：
 * - 用户尚未手动拖动亮度前（userAdjustedBrightness = false），绝不叠暗幕，严格跟随手机系统/自动亮度，避免进页二次变暗；
 * - 手机端原生窗口硬件调光生效时（!isWeb && usingNativeBrightness），由系统硬件控光，零软件暗幕；
 * - 仅当用户手动调暗且处于 Web 端或硬件调光不可用降级态时，启用柔光暗幕。
 */
export function shouldApplySoftwareBrightnessDimmer(params: {
  isWeb: boolean;
  usingNativeBrightness: boolean;
  userAdjustedBrightness: boolean;
  brightness: number;
}): boolean {
  const { isWeb, usingNativeBrightness, userAdjustedBrightness, brightness } = params;
  if (!userAdjustedBrightness) return false;
  if (!isWeb && usingNativeBrightness) return false;
  return computeSoftwareDimmerOpacity(brightness) > 0.004;
}
