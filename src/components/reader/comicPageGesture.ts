import type { ComicReadingDirection } from './comicManifest';

export interface ComicContact {
  x: number;
  y: number;
  at: number;
}

/** 横向意图只判定一次。斜向滚动、长图上下浏览都不能在抬手时误翻页。 */
export function comicDragAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 10) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.25 ? 'x' : 'y';
}

/** 老版的速度档位以 60 Hz 每帧的逻辑像素为单位，保留手感且不随刷新率变化。 */
export function comicScrollDistance(speed: number, elapsedMs: number) {
  if (!Number.isFinite(speed + elapsedMs) || speed < 0) return 0;
  return speed * 60 * Math.max(0, Math.min(elapsedMs, 50)) / 1000;
}

export function comicSwipeStep(
  start: ComicContact, end: ComicContact, width: number, direction: ComicReadingDirection
): 1 | -1 | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (width <= 0 || !Number.isFinite(width + dx + dy) || comicDragAxis(dx, dy) !== 'x') return null;
  const duration = Math.max(1, end.at - start.at);
  const distance = Math.abs(dx);
  const threshold = Math.min(80, Math.max(36, width * 0.13));
  if (distance < threshold && (distance < 22 || distance / duration < 0.42)) return null;
  return (dx < 0) === (direction === 'ltr') ? 1 : -1;
}
