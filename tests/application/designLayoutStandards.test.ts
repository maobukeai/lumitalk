import { describe, expect, it } from 'vitest';
import {
  BackupReaderPreferencesSchema,
  UiDensityModeSchema,
  UiThemeModeSchema,
} from '../../src/domain/schemas';
import {
  breakpoints,
  dawnPalette,
  getAppPalette,
  obsidianPalette,
  resolveDensitySpacing,
  resolveLayoutBreakpoint,
  resolveTouchHitSlop,
  spacing,
  tokens,
  touchTargets,
} from '../../src/theme/tokens';

describe('Design Layout Standards & Plan B (Liquid Glass + Obsidian Theme)', () => {
  it('exposes unified Dawn Mist & Obsidian Glass palettes without breaking legacy v2.0 tokens', () => {
    expect(tokens.dawn).toBe(dawnPalette);
    expect(tokens.obsidian).toBe(obsidianPalette);
    expect(getAppPalette('dawn')).toBe(dawnPalette);
    expect(getAppPalette('obsidian')).toBe(obsidianPalette);

    expect(dawnPalette.isDark).toBe(false);
    expect(dawnPalette.canvas).toBe('#FAF8F4');
    expect(dawnPalette.pine).toBe('#195E47');
    expect(dawnPalette.warm).toBe('#EE7842');

    expect(obsidianPalette.isDark).toBe(true);
    expect(obsidianPalette.canvas).toBe('#0A0B0E');
    expect(obsidianPalette.ink).toBe('#F3F6FA');
    expect(obsidianPalette.pine).toBe('#4CE0A8');
    expect(obsidianPalette.warm).toBe('#FF8A4C');

    // Legacy v2.0 tokens remain intact
    expect(tokens.bg.canvas).toBe('#FAF7F2');
    expect(tokens.brand.primary).toBe('#E8833A');
  });

  it('maintains a strict 4px/8px spacing ramp and Atlassian space.100/space.200 density profiles', () => {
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

    const compact = resolveDensitySpacing('compact');
    const comfortable = resolveDensitySpacing('comfortable');
    expect(compact.tokenLabel).toBe('space.100');
    expect(comfortable.tokenLabel).toBe('space.200');
    expect(compact.cardGap).toBeLessThan(comfortable.cardGap);
    expect(compact.sectionGap).toBeLessThan(comfortable.sectionGap);
    expect(compact.cardPadding % 4).toBe(0);
    expect(comfortable.cardPadding % 4).toBe(0);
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
    expect(resolveLayoutBreakpoint(600)).toBe('medium');
    expect(resolveLayoutBreakpoint(840)).toBe('expanded');
    expect(resolveLayoutBreakpoint(1200)).toBe('large');
    expect(resolveLayoutBreakpoint(1600)).toBe('xlarge');
  });

  it('computes symmetric hitSlop to guarantee Apple 44x44 / Android 48x48 touch targets', () => {
    expect(touchTargets.minIosWeb).toBe(44);
    expect(touchTargets.minAndroid).toBe(48);
    expect(resolveTouchHitSlop(44)).toBeUndefined();
    expect(resolveTouchHitSlop(36)).toEqual({ top: 4, bottom: 4, left: 4, right: 4 });
    expect(resolveTouchHitSlop(28)).toEqual({ top: 8, bottom: 8, left: 8, right: 8 });
  });

  it('validates uiTheme and uiDensity in backup reader preferences with backward compatibility', () => {
    expect(UiThemeModeSchema.parse('obsidian')).toBe('obsidian');
    expect(UiThemeModeSchema.parse('invalid-theme')).toBe('dawn');
    expect(UiDensityModeSchema.parse('compact')).toBe('compact');
    expect(UiDensityModeSchema.parse('invalid-density')).toBe('comfortable');

    // Legacy backup payload without uiTheme / uiDensity stays valid
    const legacy = BackupReaderPreferencesSchema.parse({
      readerFontSize: 20,
      readerNightMode: false,
      showGrowthWidgets: true,
    });
    expect(legacy.uiTheme).toBeUndefined();
    expect(legacy.uiDensity).toBeUndefined();

    // New backup payload round-trips cleanly
    const modern = BackupReaderPreferencesSchema.parse({
      readerFontSize: 20,
      readerNightMode: true,
      showGrowthWidgets: true,
      uiTheme: 'obsidian',
      uiDensity: 'compact',
    });
    expect(modern.uiTheme).toBe('obsidian');
    expect(modern.uiDensity).toBe('compact');
  });
});
