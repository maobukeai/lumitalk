export interface SeekPreview {
  targetSec: number;
  durationSec: number;
  deltaSec: number;
  cancelled?: boolean;
}

export type SeekInput = 'surface' | 'timeline' | 'shortcut';

export function formatVideoTime(seconds: number): string {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(value / 3600);
  const minutes = String(Math.floor(value / 60) % 60).padStart(2, '0');
  const secs = String(value % 60).padStart(2, '0');
  return (hours ? hours + ':' : '') + minutes + ':' + secs;
}

export interface SeekBridgeGeometry {
  /** 原已播基础段宽度比例（0..1） */
  baseRatio: number;
  /** 本次拖动增量荧光桥左起点比例（0..1） */
  bridgeStart: number;
  /** 本次拖动增量荧光桥宽度比例（0..1） */
  bridgeWidth: number;
}

export interface SeekSemanticPalette {
  accent: string;
  fill: string;
  badgeBg: string;
  badgeBorder: string;
  glow: string;
}

/** 计算三段式轨道的几何比例：原已播基础段 + 起点到落点的增量荧光桥。 */
export function resolveSeekBridgeGeometry(origin: number, progress: number): SeekBridgeGeometry {
  const safeOrigin = Number.isFinite(origin) ? Math.max(0, Math.min(1, origin)) : 0;
  const safeProgress = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  const start = Math.min(safeOrigin, safeProgress);
  const end = Math.max(safeOrigin, safeProgress);
  return {
    baseRatio: start,
    bridgeStart: start,
    bridgeWidth: end - start,
  };
}

/** 按播放场景（影视/短剧）与拖动语义（快进/快退/取消）解析高对比度霓虹光效色板。 */
export function resolveSeekSemanticPalette(options: {
  drama: boolean;
  direction: -1 | 0 | 1;
  cancelled?: boolean;
}): SeekSemanticPalette {
  if (options.cancelled) {
    return {
      accent: '#FF9890',
      fill: '#FF6B63',
      badgeBg: 'rgba(255, 107, 99, 0.22)',
      badgeBorder: 'rgba(255, 152, 144, 0.44)',
      glow: 'rgba(255, 107, 99, 0.44)',
    };
  }
  if (options.direction < 0) {
    return {
      accent: '#FFD485',
      fill: '#F0A83A',
      badgeBg: 'rgba(240, 168, 58, 0.20)',
      badgeBorder: 'rgba(255, 212, 133, 0.40)',
      glow: 'rgba(240, 168, 58, 0.42)',
    };
  }
  if (options.drama) {
    return {
      accent: '#FFA989',
      fill: '#FF7148',
      badgeBg: 'rgba(255, 113, 72, 0.22)',
      badgeBorder: 'rgba(255, 169, 137, 0.40)',
      glow: 'rgba(255, 113, 72, 0.42)',
    };
  }
  return {
    accent: '#72F3C2',
    fill: '#2ED497',
    badgeBg: 'rgba(46, 212, 151, 0.18)',
    badgeBorder: 'rgba(114, 243, 194, 0.38)',
    glow: 'rgba(46, 212, 151, 0.42)',
  };
}

export const SEEK_RULER_PX_PER_SEC = 4;
export const SEEK_RULER_MINOR_STEP_SEC = 2;
export const SEEK_RULER_MAJOR_STEP_SEC = 10;

export interface SeekRulerTick {
  sec: number;
  offsetPx: number;
  leftPx: number;
  isMajor: boolean;
  /** 靠近中心光学准星时的微距聚焦加亮系数（0..1） */
  focusBoost: number;
  /** 距中心位置计算的纯光学边缘渐隐透明度（0..1，供原生端零黑块羽化） */
  edgeOpacity: number;
}

export interface SeekRulerWindow {
  halfWidth: number;
  ticks: SeekRulerTick[];
  /** 起点在当前标尺坐标系中的水平像素（null 表示视频无时长） */
  originLeftPx: number;
  /** 起点记忆白点是否落入可视窗口内 */
  originVisible: boolean;
  /** 若起点滑出当前可视窗口，标明在左侧还是右侧边缘亮起回归提示点 */
  originEdgeHint: 'left' | 'right' | null;
  /** 底缘细微位移光丝起点像素 */
  spanLeftPx: number;
  /** 底缘细微位移光丝宽度像素 */
  spanWidthPx: number;
}

/** 按播放器宽度收敛 B1 极薄光学游标尺宽度，始终聚焦于画面正中上方且不压迫视觉。 */
export function resolveSeekRulerWidth(availableWidth: number): number {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return 236;
  if (availableWidth < 260) return Math.max(156, Math.round(availableWidth - 36));
  if (availableWidth < 480) return Math.min(238, Math.round(availableWidth - 48));
  return Math.min(268, Math.max(236, Math.round(availableWidth * 0.36)));
}

/** 计算标尺刻度在距离中心 offsetPx 处的空气羽化透明度（与 Web mask-image 曲线一致）。 */
export function computeSeekRulerEdgeOpacity(offsetPx: number, halfWidth: number): number {
  if (halfWidth <= 0) return 0;
  const ratio = Math.abs(offsetPx) / halfWidth;
  if (ratio >= 1) return 0;
  if (ratio <= 0.52) return 1;
  // 0.52 -> 1.0 平滑二次缓出至完全透明
  const t = (ratio - 0.52) / 0.48;
  return Math.max(0, Math.min(1, Number((1 - t * t).toFixed(3))));
}

/**
 * 虚拟窗口化光学游标尺计算（O(1) 渲染成本）：
 * 无论 30 秒短剧还是 4 小时电影，每帧仅输出当前可视窗口内的刻度（约 24~36 根），
 * 坐标保留亚秒小数精度以实现 60fps 丝滑胶片卷动。
 */
export function buildSeekRulerWindow(options: {
  targetSec: number;
  originSec: number;
  durationSec: number;
  widthPx: number;
  pxPerSec?: number;
  minorStepSec?: number;
  majorStepSec?: number;
}): SeekRulerWindow {
  const pxPerSec = options.pxPerSec && options.pxPerSec > 0 ? options.pxPerSec : SEEK_RULER_PX_PER_SEC;
  const minorStep = options.minorStepSec && options.minorStepSec > 0 ? options.minorStepSec : SEEK_RULER_MINOR_STEP_SEC;
  const majorStep = options.majorStepSec && options.majorStepSec > 0 ? options.majorStepSec : SEEK_RULER_MAJOR_STEP_SEC;
  const width = Math.max(80, Number.isFinite(options.widthPx) ? options.widthPx : 236);
  const halfWidth = width / 2;
  const duration = Number.isFinite(options.durationSec) ? Math.max(0, options.durationSec) : 0;
  const clampSec = (v: number) => Math.max(0, Math.min(duration, Number.isFinite(v) ? v : 0));
  const target = clampSec(options.targetSec);
  const origin = clampSec(options.originSec);

  const visibleHalfSec = (halfWidth + 4) / pxPerSec;
  const minSec = Math.max(0, Math.floor((target - visibleHalfSec) / minorStep) * minorStep);
  const maxSec = Math.min(duration, Math.ceil((target + visibleHalfSec) / minorStep) * minorStep);

  const ticks: SeekRulerTick[] = [];
  if (duration > 0) {
    for (let sec = minSec; sec <= maxSec + 0.0001; sec += minorStep) {
      const snapped = Math.round(sec * 100) / 100;
      const offsetPx = (snapped - target) * pxPerSec;
      const absOffset = Math.abs(offsetPx);
      if (absOffset > halfWidth + 2) continue;
      const edgeOpacity = computeSeekRulerEdgeOpacity(offsetPx, halfWidth);
      if (edgeOpacity <= 0.01) continue;
      const focusBoost = absOffset < 18 ? Number((1 - absOffset / 18).toFixed(3)) : 0;
      ticks.push({
        sec: snapped,
        offsetPx,
        leftPx: halfWidth + offsetPx,
        isMajor: Math.abs(snapped % majorStep) < 0.001,
        focusBoost,
        edgeOpacity,
      });
    }
  }

  const originOffsetPx = (origin - target) * pxPerSec;
  const originLeftPx = halfWidth + originOffsetPx;
  const insetMargin = 6;
  const originVisible =
    duration > 0 && originLeftPx >= insetMargin && originLeftPx <= width - insetMargin;
  const originEdgeHint: 'left' | 'right' | null =
    duration <= 0 || originVisible
      ? null
      : originOffsetPx < 0
        ? 'left'
        : 'right';

  const clampedOriginPx = Math.max(0, Math.min(width, originLeftPx));
  const spanLeftPx = Math.min(clampedOriginPx, halfWidth);
  const spanWidthPx = Math.abs(halfWidth - clampedOriginPx);

  return {
    halfWidth,
    ticks,
    originLeftPx,
    originVisible,
    originEdgeHint,
    spanLeftPx,
    spanWidthPx,
  };
}

/** 按播放器可用宽度自适应收敛灵动冰玻浮岛宽度，兼顾 360dp 手机竖屏与桌面宽屏。 */
export function resolveSeekIslandWidth(availableWidth: number): number {
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return 260;
  if (availableWidth < 280) return Math.max(180, Math.round(availableWidth - 20));
  if (availableWidth < 480) return Math.min(284, Math.round(availableWidth - 28));
  return Math.min(312, Math.max(276, Math.round(availableWidth * 0.44)));
}

/** Keep the time, playhead and change in sync, including the ends of a clip. */
export function seekReadout(preview: SeekPreview, released = false) {
  const { durationSec, targetSec, deltaSec, cancelled } = preview;
  const duration = Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0;
  const clamp = (value: number) => Math.max(0, Math.min(duration, Number.isFinite(value) ? value : 0));
  const target = clamp(targetSec);
  const origin = Number.isFinite(deltaSec) ? clamp(targetSec - deltaSec) : target;
  // Match the two displayed clocks while keeping the playhead at sub-second precision.
  const seconds = Math.abs(Math.floor(target) - Math.floor(origin));
  const direction: -1 | 0 | 1 = target < origin ? -1 : target > origin ? 1 : 0;
  const shown = cancelled && released ? origin : target;
  const change = seconds < 60 ? seconds + 's' : formatVideoTime(seconds);
  const progress = duration ? shown / duration : 0;
  const originRatio = duration ? origin / duration : 0;
  return {
    time: formatVideoTime(shown),
    duration: formatVideoTime(duration),
    shownSec: shown,
    originSec: origin,
    durationSec: duration,
    progress,
    origin: originRatio,
    direction,
    ...resolveSeekBridgeGeometry(originRatio, progress),
    label: cancelled
      ? (released ? '已取消' : '松手取消')
      : (seconds ? (direction < 0 ? '−' : '+') : '') + change,
  };
}
