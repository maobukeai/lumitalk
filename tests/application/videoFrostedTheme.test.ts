import { describe, expect, it } from 'vitest';
import { FROSTED_GLASS_THEMES } from '../../src/components/reader/frostedGlass';
import {
  formatPlaybackRateLabel,
  formatSkipSummary,
  getCinemaGlassStyle,
  getCinemaNativeBackdropProps,
  getVideoCanvasAmbientStyle,
  getVideoFrostedCardStyle,
  resolveCinemaNativeBlurPolicy,
  resolveVideoGlassTokens,
} from '../../src/components/video/videoFrostedTheme';

describe('video frosted glass theme system', () => {
  it('reuses shared V3 paper (light default) and dark frosted tokens', () => {
    const paper = resolveVideoGlassTokens('paper');
    const dark = resolveVideoGlassTokens('dark');
    expect(paper).toBe(FROSTED_GLASS_THEMES.paper);
    expect(dark).toBe(FROSTED_GLASS_THEMES.dark);
    expect(paper.isDark).toBe(false);
    expect(paper.canvas).toBe('#F5F2EA');
    expect(dark.isDark).toBe(true);
  });

  it('formats playback rates cleanly without 2.x formatting bugs', () => {
    expect(formatPlaybackRateLabel(0.5)).toBe('0.5x');
    expect(formatPlaybackRateLabel(0.75)).toBe('0.75x');
    expect(formatPlaybackRateLabel(1)).toBe('1.0x');
    expect(formatPlaybackRateLabel(1.25)).toBe('1.25x');
    expect(formatPlaybackRateLabel(1.5)).toBe('1.5x');
    expect(formatPlaybackRateLabel(2)).toBe('2.0x');
    expect(formatPlaybackRateLabel(Number.NaN)).toBe('1.0x');
    expect(formatPlaybackRateLabel(0)).toBe('1.0x');
  });

  it('formats skip intro/outro summary text accurately', () => {
    expect(formatSkipSummary(0, 0)).toBeNull();
    expect(formatSkipSummary(90, 0)).toBe('自动跳过片头 01:30');
    expect(formatSkipSummary(0, 115)).toBe('自动跳过片尾 01:55');
    expect(formatSkipSummary(90, 115)).toBe('自动跳过片头 01:30 · 片尾 01:55');
    expect(formatSkipSummary(-10, 65.9)).toBe('自动跳过片尾 01:05');
  });

  it('produces Web frosted backdrop-filter styles and safe native fallbacks', () => {
    const paper = resolveVideoGlassTokens('paper');

    const webCard = getVideoFrostedCardStyle(paper, 'popover', true) as Record<string, string>;
    expect(webCard.backdropFilter).toContain('blur(');
    expect(webCard.backdropFilter).toContain('saturate(');
    expect(webCard.backgroundImage).toContain('linear-gradient');
    expect(webCard.boxShadow).toContain('inset');

    const nativeCard = getVideoFrostedCardStyle(paper, 'popover', false) as Record<string, string>;
    expect(nativeCard.backgroundColor).toMatch(/^rgba\(/);
    expect(nativeCard.backdropFilter).toBeUndefined();

    const webAmbient = getVideoCanvasAmbientStyle(paper, true) as Record<string, string>;
    expect(webAmbient.backgroundColor).toBe('#F5F2EA');
    expect(webAmbient.backgroundImage).toContain('radial-gradient');

    const webBar = getCinemaGlassStyle('bar', true) as Record<string, string>;
    expect(webBar.backgroundImage).toContain('linear-gradient');
    expect(webBar.borderTopWidth).toBeUndefined();

    for (const kind of ['dock', 'popover', 'pane', 'pill', 'orb'] as const) {
      const webCinema = getCinemaGlassStyle(kind, true) as Record<string, string>;
      expect(webCinema.backdropFilter).toContain('blur(');
      const nativeCinema = getCinemaGlassStyle(kind, false) as Record<string, string>;
      expect(nativeCinema.backgroundColor).toMatch(/^rgba\(/);
    }

    const webPill = getCinemaGlassStyle('pill', true) as Record<string, string>;
    const webDock = getCinemaGlassStyle('dock', true) as Record<string, string>;
    expect(webPill.backdropFilter).toContain('blur(14px)');
    expect(webDock.backdropFilter).toContain('blur(16px)');

    const nativePillProps = getCinemaNativeBackdropProps('pill');
    const nativeDockProps = getCinemaNativeBackdropProps('dock');
    expect(nativePillProps.intensity).toBeLessThanOrEqual(50);
    expect(nativeDockProps.tintColor).toMatch(/^rgba\(/);
  });

  it('disables Android Dimezis live blur under 90deg rotated landscape and keeps dock uniformly translucent', () => {
    // Regression: Android Dimezis BlurView clips at portrait width (~390px) when rotated 90deg,
    // creating a hard split line across the landscape bottom dock.
    for (const kind of ['dock', 'popover', 'pane', 'pill', 'orb'] as const) {
      const rotatedAndroid = resolveCinemaNativeBlurPolicy({
        platform: 'android',
        kind,
        rotated: true,
      });
      expect(rotatedAndroid.enableAndroidLiveBlur).toBe(false);
      expect(rotatedAndroid.fallbackScrimColor).toMatch(/^rgba\(/);
    }

    // Dock fallback scrim stays uniformly translucent (~0.56), never opaque black (0.95)
    const dockRotated = resolveCinemaNativeBlurPolicy({
      platform: 'android',
      kind: 'dock',
      rotated: true,
    });
    const alphaMatch = /rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\)/.exec(
      dockRotated.fallbackScrimColor
    );
    expect(Number(alphaMatch?.[1])).toBeGreaterThanOrEqual(0.48);
    expect(Number(alphaMatch?.[1])).toBeLessThanOrEqual(0.64);

    // Non-rotated Android still allows live blur on large surfaces (dock/pane/popover)
    expect(
      resolveCinemaNativeBlurPolicy({ platform: 'android', kind: 'dock', rotated: false })
        .enableAndroidLiveBlur
    ).toBe(true);
    expect(
      resolveCinemaNativeBlurPolicy({ platform: 'android', kind: 'pill', rotated: false })
        .enableAndroidLiveBlur
    ).toBe(false);
  });
});
