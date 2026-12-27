// 与 app.json 的 imageWidth 和 render-brand.mjs 中 splash 图标的内边距一致。
export const LAUNCH_MARK_SIZE = 146 * 3.35 / 4;
export const LAUNCH_MOTION_MS = 670;
export const LAUNCH_HOLD_MS = 60;
export const LAUNCH_FADE_MS = 170;
export const LAUNCH_TIMEOUT_MS = 3200;

/** 所有等待都相对于同一次冷启动计算，数据状态变化不会重新计时。 */
export function launchWaitMs(
  elapsed: number,
  ready: boolean,
  failed: boolean,
  reduceMotion: boolean,
): number {
  if (failed) return 0;
  const deadline = !ready ? LAUNCH_TIMEOUT_MS : reduceMotion ? 0 : LAUNCH_MOTION_MS + LAUNCH_HOLD_MS;
  return Math.max(0, deadline - Math.max(0, elapsed));
}

export function launchGeometry(width: number, height: number) {
  const size = Math.min(LAUNCH_MARK_SIZE, Math.min(width, height) * 0.4);
  const lift = Math.min(size * 0.57, height * 0.105);
  return { size, lift };
}
