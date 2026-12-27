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

/** Keep the time, playhead and change in sync, including the ends of a clip. */
export function seekReadout(preview: SeekPreview, released = false) {
  const { durationSec, targetSec, deltaSec, cancelled } = preview;
  const duration = Number.isFinite(durationSec) ? Math.max(0, durationSec) : 0;
  const clamp = (value: number) => Math.max(0, Math.min(duration, Number.isFinite(value) ? value : 0));
  const target = clamp(targetSec);
  const origin = Number.isFinite(deltaSec) ? clamp(targetSec - deltaSec) : target;
  // Match the two displayed clocks while keeping the playhead at sub-second precision.
  const seconds = Math.abs(Math.floor(target) - Math.floor(origin));
  const direction = target < origin ? -1 : target > origin ? 1 : 0;
  const shown = cancelled && released ? origin : target;
  const change = seconds < 60 ? seconds + 's' : formatVideoTime(seconds);
  return {
    time: formatVideoTime(shown),
    duration: formatVideoTime(duration),
    progress: duration ? shown / duration : 0,
    origin: duration ? origin / duration : 0,
    direction,
    label: cancelled
      ? (released ? '已取消' : '松手取消')
      : (seconds ? (direction < 0 ? '−' : '+') : '') + change,
  };
}
