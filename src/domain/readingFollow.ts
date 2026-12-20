export type VerticalBox = { top: number; height: number };

/** Measurements are window-relative. The audio controls obscure part of the scroll view. */
export function paragraphScrollTarget(
  viewport: VerticalBox, paragraph: VerticalBox, offset: number, barTop?: number, center = false
): number | null {
  const { top, height } = paragraph;
  const start = viewport.top + 12;
  const bottom = Math.min(viewport.top + viewport.height, barTop ?? Infinity) - 12;
  const available = bottom - start;
  if (height <= 0 || available < 64 || ![start, bottom, top, height, offset].every(Number.isFinite)) return null;
  // A visible paragraph stays still. When a paragraph is taller than the screen,
  // position its first lines near the top and leave the rest to manual scrolling.
  const visible = top >= start - 2 && top + Math.min(height, available) <= bottom + 2;
  if (!center && visible) return null;
  const inset = Math.min(available * 0.2, Math.max(0, (available - height) / 2));
  const y = Math.max(0, Math.round(offset + top - start - inset));
  return Math.abs(y - offset) < 3 ? null : y;
}
