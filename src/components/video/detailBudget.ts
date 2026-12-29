/** Avoid a second enlargement when the original already covers the screen. */
export function detailOutput(
  w: number, h: number, boxW: number, boxH: number, density: number, fit: 'cover' | 'contain',
) {
  if (![w,h,boxW,boxH,density].every(n => Number.isFinite(n) && n > 0)) return;
  const target = (fit === 'cover' ? Math.max : Math.min)(boxW / w, boxH / h) * density;
  if (target < 1.08 || w * h > 2_073_600 || Math.max(w,h) > 1920) return;
  const scale = Math.min(target, 2.5, Math.sqrt(3_686_400 / (w*h)));
  if (scale < 1.08) return;
  return { width: Math.round(w*scale), height: Math.round(h*scale) };
}

export function overDetailBudget(samples: number, blocked: number, missed: number, dropped: number) {
  return blocked >= 3 || missed > Math.max(3, samples * 0.1) ||
    (samples >= 20 && dropped >= 2 && dropped / samples >= 0.035);
}
