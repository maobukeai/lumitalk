/** Let focused controls receive their key events before the player's global shortcuts. */
export function videoKeyTarget(event: KeyboardEvent, paneOpen = false): 'player' | 'control' | 'escape' {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return 'control';
  }
  if (event.key === 'Escape') return 'escape';
  if (paneOpen) return 'control';

  const target = event.target as HTMLElement | null;
  if (target?.isContentEditable ||
      target?.closest?.('input, textarea, select, video[controls], [role="textbox"], [role="switch"], [role="checkbox"], [role="radio"], [role="tab"], [role="slider"]')) {
    return 'control';
  }
  // The play button can keep focus after a pointer click. Keep its original Space/OSD behavior.
  if ((isVideoSpace(event) || event.key === 'Enter') &&
      target?.closest?.('button, a[href], [role="button"], [role="menuitem"]') &&
      !target.closest('[data-video-playback]')) {
    return 'control';
  }
  return 'player';
}

export function isVideoSpace(event: KeyboardEvent): boolean {
  return event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space';
}
