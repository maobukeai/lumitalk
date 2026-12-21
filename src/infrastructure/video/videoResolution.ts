export const HD_QUALITY_ERROR = '这条线路未达到高清要求（至少 1280 × 720）。请切换线路或选择其他影片。';

export type VideoSourceResolution = '720p' | '1080p' | '4K';

export function getVideoResolutionTier(width: number, height: number): VideoSourceResolution | null {
  if (classifyVideoDimensions(width, height) !== 'hd') return null;
  const longEdge = Math.max(width, height);
  const shortEdge = Math.min(width, height);
  if (longEdge >= 3840 && shortEdge >= 2160) return '4K';
  if (longEdge >= 1920 && shortEdge >= 1080) return '1080p';
  return '720p';
}

export function classifyVideoDimensions(width: number, height: number): 'unknown' | 'sd' | 'hd' {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 'unknown';
  return Math.max(width, height) >= 1280 && Math.min(width, height) >= 720 ? 'hd' : 'sd';
}

export function selectHdHlsLevels(levels: readonly { width: number; height: number }[]): {
  remove: number[];
  start: number;
} | null {
  const remove: number[] = [];
  let start = -1;
  let largestArea = 0;
  levels.forEach(({ width, height }, index) => {
    if (classifyVideoDimensions(width, height) !== 'hd') {
      remove.push(index);
      return;
    }
    const area = width * height;
    if (area > largestArea) {
      largestArea = area;
      start = index - remove.length;
    }
  });
  return start < 0 ? null : { remove: remove.reverse(), start };
}
