import { describe, expect, it } from 'vitest';
import { DEFAULT_COMIC_READER_PREFS } from '../../src/components/reader/comicManifest';
import {
  buildTintedFrostedTokens,
  buildTocRangeBuckets,
  clampComicBrightness,
  clampComicEyeCare,
  COMIC_ATMOSPHERE_PRESETS,
  computeComicDimmerOpacity,
  computeComicEyeCareOpacity,
  formatClockHHMM,
  FROSTED_GLASS_THEMES,
  getFloatingIslandGlassCss,
  getFloatingIslandNativeBackdropProps,
  getFrostedSurfaceStyle,
  getWebFrostedSurfaceCss,
} from '../../src/components/reader/frostedGlass';
import { WEREAD_PRESET_THEME_LIST, WEREAD_THEMES } from '../../src/components/reader/readerVisualPrefs';

describe('shared frosted glass reader system V3', () => {
  it('defaults comic reader to light dawn paper frosted theme', () => {
    expect(DEFAULT_COMIC_READER_PREFS.canvasTheme).toBe('paper');
    expect(FROSTED_GLASS_THEMES.paper.isDark).toBe(false);
    expect(FROSTED_GLASS_THEMES.paper.canvas).toBe('#F5F2EA');
    expect(FROSTED_GLASS_THEMES.gray.isDark).toBe(true);
    expect(FROSTED_GLASS_THEMES.dark.isDark).toBe(true);
  });

  it('produces translucent Web backdrop-filter frosted styles and native translucent fallbacks', () => {
    for (const key of ['paper', 'gray', 'dark'] as const) {
      const tokens = FROSTED_GLASS_THEMES[key];
      const barCss = getWebFrostedSurfaceCss(tokens, 'bar');
      const drawerCss = getWebFrostedSurfaceCss(tokens, 'drawer');
      expect(barCss.backdropFilter).toContain('blur(');
      expect(barCss.backdropFilter).toContain('saturate(');
      expect(drawerCss.backgroundImage).toContain('linear-gradient');
      expect(drawerCss.boxShadow).toContain('inset');

      const nativeStyle = getFrostedSurfaceStyle(tokens, 'drawer', false);
      expect(nativeStyle.backgroundColor).toMatch(/^rgba\(/);
      const nativeAlpha = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/.exec(
        String(nativeStyle.backgroundColor)
      );
      expect(nativeAlpha).not.toBeNull();
      // Bare native fallback (when no live BlurView target exists) must stay >= 0.94 to prevent sharp text bleed-through
      expect(Number(nativeAlpha![1])).toBeGreaterThanOrEqual(0.94);

      // Liquid Glass Floating Islands keep crystal-clear 0.38–0.60 alpha and light 14–16px blur
      const islandCss = getFloatingIslandGlassCss(tokens, 'island');
      const dockCss = getFloatingIslandGlassCss(tokens, 'dock');
      expect(islandCss.backdropFilter).toContain('blur(14px)');
      expect(dockCss.backdropFilter).toContain('blur(16px)');
      const islandAlphas = [
        ...(islandCss.backgroundImage ?? '').matchAll(/rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/g),
      ].map((m) => Number(m[1]));
      expect(islandAlphas.length).toBeGreaterThanOrEqual(2);
      for (const alpha of islandAlphas) {
        expect(alpha).toBeGreaterThanOrEqual(0.35);
        expect(alpha).toBeLessThanOrEqual(0.6);
      }
      const nativeIsland = getFloatingIslandNativeBackdropProps(tokens, 'island');
      expect(nativeIsland.intensity).toBeGreaterThanOrEqual(40);
      expect(nativeIsland.intensity).toBeLessThanOrEqual(56);
    }
  });

  it('derives harmonious translucent frosted glass tokens for all 10 novel paper themes', () => {
    for (const key of WEREAD_PRESET_THEME_LIST) {
      const novelTheme = WEREAD_THEMES[key];
      const frosted = buildTintedFrostedTokens({
        paperBg: novelTheme.paperBg,
        isDark: novelTheme.isDark,
        accent: novelTheme.accent,
        warm: novelTheme.warm,
        ink: novelTheme.ink,
        inkMuted: novelTheme.inkMuted,
      });
      expect(frosted.isDark).toBe(novelTheme.isDark);
      expect(frosted.glassDrawerBg).toContain('linear-gradient');
      expect(frosted.glassBarBg).toContain('rgba(');
      for (const kind of ['island', 'dock', 'pill'] as const) {
        const css = getFloatingIslandGlassCss(frosted, kind);
        const opacity = css.backgroundColor?.match(/,\s*([\d.]+)\)$/)?.[1];
        expect(Number(opacity)).toBeGreaterThanOrEqual(0.9);
      }
      // Ensure translucent chromeBg on novel themes (never 0.96+ opaque slab)
      const alphaMatch = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/.exec(novelTheme.chromeBg);
      expect(alphaMatch).not.toBeNull();
      expect(Number(alphaMatch![1])).toBeLessThanOrEqual(0.8);
    }
  });

  it('clamps brightness and eye-care filter values and maps atmosphere presets accurately', () => {
    expect(clampComicBrightness(120)).toBe(100);
    expect(clampComicBrightness(10)).toBe(40);
    expect(clampComicBrightness(Number.NaN)).toBe(100);
    expect(computeComicDimmerOpacity(100)).toBe(0);
    expect(computeComicDimmerOpacity(40)).toBeCloseTo(0.39, 2);

    expect(clampComicEyeCare(-5)).toBe(0);
    expect(clampComicEyeCare(80)).toBe(45);
    expect(computeComicEyeCareOpacity(0)).toBe(0);
    expect(computeComicEyeCareOpacity(22)).toBeCloseTo(0.22, 2);

    expect(COMIC_ATMOSPHERE_PRESETS.day.canvasTheme).toBe('paper');
    expect(COMIC_ATMOSPHERE_PRESETS.warm.eyeCare).toBeGreaterThan(0);
    expect(COMIC_ATMOSPHERE_PRESETS.night.canvasTheme).toBe('dark');
  });

  it('builds TOC range filter buckets and formats HH:MM clock labels', () => {
    expect(buildTocRangeBuckets(0)).toEqual([]);
    expect(buildTocRangeBuckets(8)).toHaveLength(1);
    const buckets18 = buildTocRangeBuckets(18);
    expect(buckets18.map((b) => b.label)).toEqual(['全部 (1–18)', '01–10', '11–18']);
    const buckets130 = buildTocRangeBuckets(130);
    expect(buckets130[0]?.label).toBe('全部 (1–130)');
    expect(buckets130[1]?.label).toBe('001–050');
    expect(buckets130[buckets130.length - 1]?.label).toBe('101–130');

    expect(formatClockHHMM(new Date(2026, 0, 1, 9, 5))).toBe('09:05');
    expect(formatClockHHMM(new Date(2026, 0, 1, 17, 42))).toBe('17:42');
  });
});
