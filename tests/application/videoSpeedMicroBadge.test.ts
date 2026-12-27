import { describe, expect, it } from 'vitest';
import {
  SPEED_BOOST_TIERS,
  VIDEO_PLAYBACK_RATES,
  formatSpeedMicroLabel,
  resolveSpeedVisualProfile,
  sanitizeSelectablePlaybackRate,
} from '../../src/components/video/videoPlaybackTuning';

describe('VideoSpeedMicroBadge pure logic', () => {
  it('formats playback rates cleanly with authentic multiplication sign and zero verbose text', () => {
    expect(formatSpeedMicroLabel(0.5)).toBe('0.5×');
    expect(formatSpeedMicroLabel(0.75)).toBe('0.75×');
    expect(formatSpeedMicroLabel(1)).toBe('1.0×');
    expect(formatSpeedMicroLabel(1.25)).toBe('1.25×');
    expect(formatSpeedMicroLabel(1.5)).toBe('1.5×');
    expect(formatSpeedMicroLabel(2)).toBe('2.0×');
    expect(formatSpeedMicroLabel(3)).toBe('3.0×');
    expect(formatSpeedMicroLabel(Number.NaN)).toBe('1.0×');
  });

  it('accelerates chevron flow cycle monotonically with higher boost tiers', () => {
    const normal = resolveSpeedVisualProfile(1.0);
    const mild = resolveSpeedVisualProfile(1.5);
    const fast = resolveSpeedVisualProfile(2.0);
    const turbo = resolveSpeedVisualProfile(3.0);

    expect(normal.showChevrons).toBe(false);
    expect(normal.tier).toBe('normal');

    expect(mild.showChevrons).toBe(true);
    expect(fast.showChevrons).toBe(true);
    expect(turbo.showChevrons).toBe(true);
    expect(turbo.tier).toBe('turbo');

    expect(mild.cycleMs).toBeGreaterThan(fast.cycleMs);
    expect(fast.cycleMs).toBeGreaterThan(turbo.cycleMs);
    expect(turbo.cycleMs).toBeGreaterThan(0);
  });

  it('exposes the 3 boost slide tiers in ascending order', () => {
    expect(SPEED_BOOST_TIERS).toEqual([1.5, 2.0, 3.0]);
  });

  it('includes 3.0x in selectable video playback rates and preserves 3.0x saved prefs', () => {
    expect(VIDEO_PLAYBACK_RATES).toEqual([0.5, 0.75, 1, 1.25, 1.5, 2, 3]);
    expect(sanitizeSelectablePlaybackRate(3)).toBe(3);
    expect(sanitizeSelectablePlaybackRate(1.5)).toBe(1.5);
    expect(sanitizeSelectablePlaybackRate(0.5)).toBe(0.5);
    expect(sanitizeSelectablePlaybackRate(0.2)).toBe(1);
    expect(sanitizeSelectablePlaybackRate(5)).toBe(1);
    expect(sanitizeSelectablePlaybackRate(undefined)).toBe(1);
  });
});
