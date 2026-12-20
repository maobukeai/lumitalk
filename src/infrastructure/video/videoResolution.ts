export const HD_QUALITY_ERROR = '这条线路未达到高清要求（至少 1280 × 720）。请切换线路或选择其他影片。';

export function classifyVideoDimensions(width: number, height: number): 'unknown' | 'sd' | 'hd' {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return 'unknown';
  return Math.max(width, height) >= 1280 && Math.min(width, height) >= 720 ? 'hd' : 'sd';
}
