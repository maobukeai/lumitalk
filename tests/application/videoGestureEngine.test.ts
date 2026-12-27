import { describe, expect, it } from 'vitest';
import {
  classifyDragGesture,
  computeLevelFromVerticalDrag,
  computeSeekPreviewFromDrag,
  computeSoftwareDimmerOpacity,
  computeTouchDistance,
  computeWheelSeekTarget,
  computeWheelVolume,
  isInSystemEdgeGuard,
  mapDeltaToLogical,
  resolveDoubleTapZone,
  resolveLongPressBoostRateFromSlide,
  resolvePinchAspectMode,
  shouldApplySoftwareBrightnessDimmer,
} from '../../src/components/video/videoGestureEngine';

describe('videoGestureEngine', () => {
  it('maps physical deltas to logical canvas coordinates in normal and +90deg rotated fullscreen', () => {
    expect(mapDeltaToLogical(40, -25, false)).toEqual({ dx: 40, dy: -25 });
    // +90deg clockwise rotation: moving down (+Y) advances logical right (+X); moving right (+X) moves logical up (-Y)
    expect(mapDeltaToLogical(30, 50, true)).toEqual({ dx: 50, dy: -30 });
    expect(mapDeltaToLogical(-20, -40, true)).toEqual({ dx: -40, dy: 20 });
  });

  it('guards 24dp edges to avoid colliding with OS back swipe and notification pull', () => {
    expect(isInSystemEdgeGuard({ x: 10, y: 200, width: 390, height: 844 })).toBe(true);
    expect(isInSystemEdgeGuard({ x: 380, y: 200, width: 390, height: 844 })).toBe(true);
    expect(isInSystemEdgeGuard({ x: 195, y: 12, width: 390, height: 844 })).toBe(true);
    expect(isInSystemEdgeGuard({ x: 195, y: 830, width: 390, height: 844 })).toBe(true);
    expect(isInSystemEdgeGuard({ x: 195, y: 400, width: 390, height: 844 })).toBe(false);
  });

  it('classifies horizontal seek vs left-side brightness vs right-side volume cleanly', () => {
    // Horizontal drag -> seek
    expect(classifyDragGesture({ startX: 180, width: 400, dx: 24, dy: 6 })).toBe('seek');
    // Live stream disables horizontal seek
    expect(classifyDragGesture({ startX: 180, width: 400, dx: 24, dy: 6, isLive: true })).toBeNull();
    // Vertical drag on left 45% -> brightness
    expect(classifyDragGesture({ startX: 80, width: 400, dx: 4, dy: -28 })).toBe('brightness');
    // Vertical drag on right 45% -> volume
    expect(classifyDragGesture({ startX: 320, width: 400, dx: 4, dy: -28 })).toBe('volume');
    // Vertical drag in middle 10% deadband -> null
    expect(classifyDragGesture({ startX: 200, width: 400, dx: 2, dy: -28 })).toBeNull();
    // Sub-threshold tiny jitter -> null
    expect(classifyDragGesture({ startX: 80, width: 400, dx: 5, dy: -8 })).toBeNull();
  });

  it('computes adaptive horizontal seek delta and swipe-up cancel zone', () => {
    // Long 2400s episode: full width spans 180s -> dragging half width right adds +90s
    const mid = computeSeekPreviewFromDrag({
      startSec: 600,
      durationSec: 2400,
      logicalDx: 200,
      logicalDy: -8,
      stageWidth: 400,
    });
    expect(mid.targetSec).toBe(690);
    expect(mid.deltaSec).toBe(90);
    expect(mid.cancelled).toBe(false);

    const fine = computeSeekPreviewFromDrag({
      startSec: 12.25, durationSec: 30, logicalDx: 25, logicalDy: 0, stageWidth: 400,
    });
    expect(fine.targetSec).toBeCloseTo(14.125);
    expect(fine.deltaSec).toBeCloseTo(1.875);

    // Dragging up >= 68px enters cancel zone
    const cancelled = computeSeekPreviewFromDrag({
      startSec: 600,
      durationSec: 2400,
      logicalDx: 100,
      logicalDy: -75,
      stageWidth: 400,
    });
    expect(cancelled.cancelled).toBe(true);

    // Short 60s clip: clamped at boundaries cleanly
    const clamped = computeSeekPreviewFromDrag({
      startSec: 10,
      durationSec: 60,
      logicalDx: -500,
      logicalDy: 0,
      stageWidth: 400,
    });
    expect(clamped.targetSec).toBe(0);
    expect(clamped.deltaSec).toBe(-10);
  });

  it('maps vertical drag smoothly to clamped volume and brightness levels', () => {
    // Dragging upward (negative dy) increases level
    const up = computeLevelFromVerticalDrag({
      startLevel: 0.5,
      logicalDy: -60,
      stageHeight: 200,
      min: 0,
      max: 1,
    });
    expect(up).toBeGreaterThan(0.8);
    expect(up).toBeLessThanOrEqual(1);

    // Brightness respects minimum floor 0.08
    const down = computeLevelFromVerticalDrag({
      startLevel: 0.2,
      logicalDy: 240,
      stageHeight: 200,
      min: 0.08,
      max: 1,
    });
    expect(down).toBe(0.08);
  });

  it('supports sliding left/right during long-press boost to pick 1.5x / 2.0x / 3.0x', () => {
    expect(resolveLongPressBoostRateFromSlide({ normalRate: 1, logicalDx: 0 })).toBe(2);
    expect(resolveLongPressBoostRateFromSlide({ normalRate: 2, logicalDx: 0 })).toBe(3);
    expect(resolveLongPressBoostRateFromSlide({ normalRate: 1, logicalDx: -50 })).toBe(1.5);
    expect(resolveLongPressBoostRateFromSlide({ normalRate: 1, logicalDx: 55 })).toBe(3);
  });

  it('splits double-tap zones into rewind / toggle / forward and handles live streams', () => {
    expect(resolveDoubleTapZone({ x: 50, width: 400 })).toBe('rewind');
    expect(resolveDoubleTapZone({ x: 200, width: 400 })).toBe('toggle');
    expect(resolveDoubleTapZone({ x: 350, width: 400 })).toBe('forward');
    expect(resolveDoubleTapZone({ x: 50, width: 400, isLive: true })).toBe('toggle');
  });

  it('detects two-finger pinch zoom to toggle cover vs contain', () => {
    expect(computeTouchDistance({ pageX: 0, pageY: 0 }, { pageX: 30, pageY: 40 })).toBe(50);
    expect(resolvePinchAspectMode(100, 118)).toBe('cover');
    expect(resolvePinchAspectMode(100, 82)).toBe('contain');
    expect(resolvePinchAspectMode(100, 105)).toBeNull();
  });

  it('computes PC mouse wheel volume (±5%) and Shift+wheel seek (±5s) accurately', () => {
    expect(computeWheelVolume(0.5, -120)).toBe(0.55);
    expect(computeWheelVolume(0.5, 120)).toBe(0.45);
    expect(computeWheelVolume(1, -120)).toBe(1);
    expect(computeWheelVolume(0, 120)).toBe(0);

    expect(computeWheelSeekTarget({ currentSec: 100, durationSec: 500, delta: 120 })).toBe(105);
    expect(computeWheelSeekTarget({ currentSec: 2, durationSec: 500, delta: -120 })).toBe(0);
  });

  it('converts brightness level cleanly into software dimmer opacity', () => {
    expect(computeSoftwareDimmerOpacity(1)).toBe(0);
    expect(computeSoftwareDimmerOpacity(0.5)).toBeCloseTo(0.36, 2);
    expect(computeSoftwareDimmerOpacity(0.08)).toBeCloseTo(0.662, 2);
  });

  it('never applies software dimmer veil on initial entry before manual drag (stays synced with phone auto-brightness)', () => {
    // Regression: on mobile entry, getPlayerWindowBrightness() returns current auto-brightness (e.g. 0.45 or fallback 0.72)
    // while usingNativeBrightness may still be false. Never stack a black veil on top of OS brightness before user drags.
    expect(
      shouldApplySoftwareBrightnessDimmer({
        isWeb: false,
        usingNativeBrightness: false,
        userAdjustedBrightness: false,
        brightness: 0.45,
      })
    ).toBe(false);
    expect(
      shouldApplySoftwareBrightnessDimmer({
        isWeb: false,
        usingNativeBrightness: false,
        userAdjustedBrightness: false,
        brightness: 0.72,
      })
    ).toBe(false);
    expect(
      shouldApplySoftwareBrightnessDimmer({
        isWeb: true,
        usingNativeBrightness: false,
        userAdjustedBrightness: false,
        brightness: 0.5,
      })
    ).toBe(false);

    // Once user drags on mobile with native hardware brightness active -> still zero software veil (no double dimming)
    expect(
      shouldApplySoftwareBrightnessDimmer({
        isWeb: false,
        usingNativeBrightness: true,
        userAdjustedBrightness: true,
        brightness: 0.35,
      })
    ).toBe(false);

    // Manual drag on Web or native fallback without hardware brightness -> activates software veil when dimmed
    expect(
      shouldApplySoftwareBrightnessDimmer({
        isWeb: true,
        usingNativeBrightness: false,
        userAdjustedBrightness: true,
        brightness: 0.5,
      })
    ).toBe(true);
    expect(
      shouldApplySoftwareBrightnessDimmer({
        isWeb: false,
        usingNativeBrightness: false,
        userAdjustedBrightness: true,
        brightness: 0.5,
      })
    ).toBe(true);
    expect(
      shouldApplySoftwareBrightnessDimmer({
        isWeb: true,
        usingNativeBrightness: false,
        userAdjustedBrightness: true,
        brightness: 1,
      })
    ).toBe(false);
  });
});
