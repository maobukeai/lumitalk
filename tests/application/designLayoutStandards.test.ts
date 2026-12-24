import { describe, expect, it } from 'vitest';
import {
  breakpoints,
  dawnPalette,
  resolveLayoutBreakpoint,
  resolveTouchHitSlop,
  spacing,
  tokens,
  touchTargets,
} from '../../src/theme/tokens';

describe('Design Layout Standards (Six-System Unified Tokens)', () => {
  it('exposes unified Dawn Mist palette without breaking legacy v2.0 tokens', () => {
    expect(tokens.dawn).toBe(dawnPalette);
    expect(dawnPalette.canvas).toBe('#FAF8F4');
    expect(dawnPalette.pine).toBe('#195E47');
    expect(dawnPalette.pineDark).toBe('#144B38');
    expect(dawnPalette.warm).toBe('#EE7842');
    // Legacy v2.0 tokens remain intact
    expect(tokens.bg.canvas).toBe('#FAF7F2');
    expect(tokens.brand.primary).toBe('#E8833A');
  });

  it('maintains a strict 4px/8px spacing ramp with optical 2/6/10 adjustments', () => {
    const coreSteps = [
      spacing[0],
      spacing[1],
      spacing[2],
      spacing[3],
      spacing[4],
      spacing[5],
      spacing[6],
      spacing[8],
      spacing[10],
      spacing[12],
      spacing[16],
      spacing[20],
    ];
    for (const val of coreSteps) {
      expect(val % 4).toBe(0);
    }
    expect(spacing[0.5]).toBe(2);
    expect(spacing[1.5]).toBe(6);
    expect(spacing[2.5]).toBe(10);
    // Semantic aliases stay compatible
    expect(spacing.xs).toBe(4);
    expect(spacing.sm).toBe(8);
    expect(spacing.md).toBe(12);
    expect(spacing.lg).toBe(16);
    expect(spacing.page).toBe(20);
    expect(spacing.cardGap).toBe(16);
    expect(spacing.sectionGap).toBe(24);
  });

  it('resolves Material Design 3 five-tier responsive breakpoints accurately', () => {
    expect(breakpoints).toEqual({
      compact: 0,
      medium: 600,
      expanded: 840,
      large: 1200,
      xlarge: 1600,
    });
    expect(resolveLayoutBreakpoint(375)).toBe('compact');
    expect(resolveLayoutBreakpoint(599)).toBe('compact');
    expect(resolveLayoutBreakpoint(600)).toBe('medium');
    expect(resolveLayoutBreakpoint(839)).toBe('medium');
    expect(resolveLayoutBreakpoint(840)).toBe('expanded');
    expect(resolveLayoutBreakpoint(1199)).toBe('expanded');
    expect(resolveLayoutBreakpoint(1200)).toBe('large');
    expect(resolveLayoutBreakpoint(1599)).toBe('large');
    expect(resolveLayoutBreakpoint(1600)).toBe('xlarge');
  });

  it('computes symmetric hitSlop to guarantee Apple 44x44 / Android 48x48 touch targets', () => {
    expect(touchTargets.minIosWeb).toBe(44);
    expect(touchTargets.minAndroid).toBe(48);
    expect(resolveTouchHitSlop(44)).toBeUndefined();
    expect(resolveTouchHitSlop(48)).toBeUndefined();
    expect(resolveTouchHitSlop(36)).toEqual({ top: 4, bottom: 4, left: 4, right: 4 });
    expect(resolveTouchHitSlop(32)).toEqual({ top: 6, bottom: 6, left: 6, right: 6 });
    expect(resolveTouchHitSlop(28)).toEqual({ top: 8, bottom: 8, left: 8, right: 8 });
    expect(resolveTouchHitSlop(36, 48)).toEqual({ top: 6, bottom: 6, left: 6, right: 6 });
  });
});
