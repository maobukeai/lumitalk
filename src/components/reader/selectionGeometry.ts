/** Fit the annotation tools around the selected text, including the native selection UI. */
export function selectionPopoverLayout(
  rect: { left: number; top: number; width: number; bottom: number },
  width: number,
  height: number,
  touchSelection: boolean,
) {
  const edge = 10;
  const toolbarWidth = Math.max(0, Math.min(314, width - 2 * edge));
  const toolbarHeight = 110;
  const centerX = rect.left + rect.width / 2;
  const left = Math.max(edge, Math.min(width - toolbarWidth - edge, centerX - toolbarWidth / 2));
  const aboveGap = touchSelection ? 68 : 12;
  // The OS puts its action bar below the text if it cannot fit above it.
  const belowGap = touchSelection ? (rect.top < aboveGap ? 84 : 32) : 12;
  const above = rect.top - aboveGap - toolbarHeight;
  const below = rect.bottom + belowGap;
  const lastTop = Math.max(edge, height - toolbarHeight - edge);
  const placeBottom = below <= lastTop
    ? touchSelection || above < edge
    : above < edge && lastTop - below > above - edge;
  return {
    left,
    top: Math.max(edge, Math.min(lastTop, placeBottom ? below : above)),
    placeBottom,
    caretDx: Math.max(-96, Math.min(96, Math.round(centerX - (left + toolbarWidth / 2)))),
  };
}
