import { breakpoints } from './tokens';

/** Insets and sizes are logical pixels, including in the framed phone preview. */
export const MOBILE_TAB_BAR_HEIGHT = 64;
export const MOBILE_TAB_BAR_CLEARANCE = 96;

export function tabContentInset(isWide: boolean, bottom: number): number {
  // The floating bar already includes a 12dp margin on devices without a home indicator.
  return isWide ? 32 + bottom : MOBILE_TAB_BAR_CLEARANCE + Math.max(0, bottom - 12);
}

/** Keep the dial dock next to the prompt on a landscape phone, even below tablet width. */
export function callHomeLayout(width: number, height: number) {
  const landscape = width >= 480 && height < 540;
  const columns = width >= breakpoints.expanded || landscape;
  // Reserve room for the lock icon and all six characters of the permission label.
  const compactDock = landscape || width < 380;
  const gap = landscape ? 16 : width < 960 ? 28 : 48;
  // The animated canvas extends beyond the sphere. Budget for the full wave, not just the circle.
  const availableColumn = Math.max(0, Math.min(456, (width - gap - 64) / 2));
  const target = landscape ? Math.max(64, Math.min(156, height - 270)) : 212;
  const columnDiameter = Math.floor(Math.min(availableColumn / 1.9, target));
  return { columns, landscape, compactDock, gap, columnDiameter };
}

export function webKeyboardInset(
  layoutHeight: number,
  viewport: { height: number; offsetTop: number; scale: number } | null | undefined,
  editing: boolean,
): number {
  // A zoomed visual viewport or a collapsing browser toolbar isn't a keyboard.
  if (!editing || !viewport || Math.abs(viewport.scale - 1) > 0.02) return 0;
  const covered = Math.round(layoutHeight - viewport.height - Math.max(0, viewport.offsetTop));
  return covered >= 100 ? covered : 0;
}

export function sheetMetrics(
  height: number,
  maxHeightRatio: number,
  isWide: boolean,
  top: number,
  bottom: number,
) {
  const short = height < 500;
  const margin = isWide && !short ? 24 : 8;
  const topGap = Math.max(margin, top + 4);
  // On a bottom sheet the safe area is part of the panel, below its last control.
  const bottomGap = isWide ? Math.max(margin, bottom + 4) : 0;
  const room = Math.max(0, height - topGap - bottomGap);
  const maxHeight = short ? room : Math.min(room, Math.round(height * maxHeightRatio));
  return { short, topGap, bottomGap, maxHeight };
}
