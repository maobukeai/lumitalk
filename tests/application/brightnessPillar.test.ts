import { describe, expect, it } from 'vitest';
import {
  computePillarDragFromY,
  computePillarFillPercent,
  resolveActiveAtmosphereKey,
} from '../../src/components/reader/brightnessPillarLogic';

describe('brightnessPillarLogic (Scheme B vertical light pillars)', () => {
  it('maps vertical pointer coordinates cleanly to brightness (40..100) and eyeCare (0..45)', () => {
    // Top (localY = 0) -> max, Bottom (localY = 176) -> min, Middle -> midpoint
    expect(computePillarDragFromY(0, 176, 40, 100)).toEqual({
      value: 100,
      rubberBandY: 0,
      stretchRatio: 0,
    });
    expect(computePillarDragFromY(176, 176, 40, 100)).toEqual({
      value: 40,
      rubberBandY: 0,
      stretchRatio: 0,
    });
    expect(computePillarDragFromY(88, 176, 40, 100).value).toBe(70);
    expect(computePillarDragFromY(0, 176, 0, 45).value).toBe(45);
    expect(computePillarDragFromY(176, 176, 0, 45).value).toBe(0);
  });

  it('applies damped rubber-band over-stretch when dragging beyond top or bottom edge', () => {
    const overTop = computePillarDragFromY(-40, 176, 40, 100);
    expect(overTop.value).toBe(100);
    expect(overTop.rubberBandY).toBeLessThan(0);
    expect(overTop.rubberBandY).toBeGreaterThanOrEqual(-7);
    expect(overTop.stretchRatio).toBeGreaterThan(0);
    expect(overTop.stretchRatio).toBeLessThanOrEqual(0.045);

    const overBottom = computePillarDragFromY(220, 176, 0, 45);
    expect(overBottom.value).toBe(0);
    expect(overBottom.rubberBandY).toBeGreaterThan(0);
    expect(overBottom.rubberBandY).toBeLessThanOrEqual(7);
    expect(overBottom.stretchRatio).toBeGreaterThan(0);
  });

  it('computes clamped liquid fill percentage accurately', () => {
    expect(computePillarFillPercent(40, 40, 100)).toBe(0);
    expect(computePillarFillPercent(70, 40, 100)).toBe(50);
    expect(computePillarFillPercent(100, 40, 100)).toBe(100);
    expect(computePillarFillPercent(150, 40, 100)).toBe(100);
    expect(computePillarFillPercent(0, 0, 45)).toBe(0);
    expect(computePillarFillPercent(22.5, 0, 45)).toBe(50);
  });

  it('matches atmosphere presets within +-2 tolerance and returns null when customized', () => {
    expect(resolveActiveAtmosphereKey('paper', 100, 0)).toBe('day');
    expect(resolveActiveAtmosphereKey('paper', 87, 23)).toBe('warm');
    expect(resolveActiveAtmosphereKey('dark', 68, 12)).toBe('night');
    expect(resolveActiveAtmosphereKey('gray', 80, 10)).toBeNull();
  });
});
