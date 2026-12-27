export interface HorizontalRailEdgeState {
  canScrollLeft: boolean;
  canScrollRight: boolean;
}

export interface HorizontalRailMetrics {
  scrollX: number;
  viewportWidth: number;
  contentWidth: number;
  threshold?: number;
}

export interface HorizontalChipLayout {
  x: number;
  width: number;
}

export interface HorizontalWheelInput {
  deltaX: number;
  deltaY: number;
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

export interface HorizontalWheelResult {
  nextScrollLeft: number;
  shouldPreventDefault: boolean;
}

/**
 * 计算横向单行胶囊栏左右两侧是否仍有未展示的溢出内容。
 */
export function computeHorizontalRailEdgeState({
  scrollX,
  viewportWidth,
  contentWidth,
  threshold = 2,
}: HorizontalRailMetrics): HorizontalRailEdgeState {
  if (viewportWidth <= 0 || contentWidth <= 0) {
    return { canScrollLeft: false, canScrollRight: false };
  }
  const maxScroll = Math.max(0, contentWidth - viewportWidth);
  if (maxScroll <= threshold) {
    return { canScrollLeft: false, canScrollRight: false };
  }
  const clampedX = Math.max(0, Math.min(maxScroll, scrollX));
  return {
    canScrollLeft: clampedX > threshold,
    canScrollRight: clampedX < maxScroll - threshold,
  };
}

/**
 * 为 Web 端生成动态边缘渐隐 mask-image：仅在对应方向存在溢出时渐隐，避免裁淡首尾可见胶囊。
 */
export function buildWebHorizontalFadeMask(
  canScrollLeft: boolean,
  canScrollRight: boolean,
  fadePx = 20
): string | undefined {
  if (!canScrollLeft && !canScrollRight) return undefined;
  const edge = `${Math.max(4, Math.round(fadePx))}px`;
  if (canScrollLeft && canScrollRight) {
    return `linear-gradient(90deg, transparent 0%, #000 ${edge}, #000 calc(100% - ${edge}), transparent 100%)`;
  }
  if (canScrollRight) {
    return `linear-gradient(90deg, #000 0%, #000 calc(100% - ${edge}), transparent 100%)`;
  }
  return `linear-gradient(90deg, transparent 0%, #000 ${edge}, #000 100%)`;
}

/**
 * 计算将选中胶囊居中滚入可视区的目标 X 偏移，并自动夹紧到合法滚动范围。
 */
export function computeHorizontalChipCenterX(
  layout: HorizontalChipLayout,
  viewportWidth: number,
  contentWidth: number
): number {
  if (viewportWidth <= 0 || contentWidth <= viewportWidth) return 0;
  const maxScroll = Math.max(0, contentWidth - viewportWidth);
  const rawTarget = layout.x - (viewportWidth - layout.width) / 2;
  return Math.max(0, Math.min(maxScroll, rawTarget));
}

/**
 * 将桌面端鼠标纵向滚轮转换为单行分类栏横向滚动：
 * - 若为原生横向滚动（触控板双指滑）或容器无横向溢出，直接交还默认行为；
 * - 若已在对应边界无法继续移动，放行滚轮避免卡住外层列表。
 */
export function resolveHorizontalWheelDelta({
  deltaX,
  deltaY,
  scrollLeft,
  scrollWidth,
  clientWidth,
}: HorizontalWheelInput): HorizontalWheelResult | null {
  const maxScroll = scrollWidth - clientWidth;
  if (maxScroll <= 1) return null;
  if (deltaY === 0 || Math.abs(deltaY) <= Math.abs(deltaX)) return null;

  const nextScrollLeft = Math.max(0, Math.min(maxScroll, scrollLeft + deltaY));
  if (Math.abs(nextScrollLeft - scrollLeft) <= 0.5) return null;

  return {
    nextScrollLeft,
    shouldPreventDefault: true,
  };
}
