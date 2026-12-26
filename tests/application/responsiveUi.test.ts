import { describe, expect, it } from 'vitest';
import { computeContrastRatio } from '../../src/components/reader/readerVisualPrefs';
import { selectionPopoverLayout } from '../../src/components/reader/selectionGeometry';
import { dawnPalette, obsidianPalette } from '../../src/theme/tokens';
import {
  callHomeLayout,
  MOBILE_TAB_BAR_HEIGHT,
  sheetMetrics,
  tabContentInset,
  webKeyboardInset,
} from '../../src/theme/viewport';

describe('responsive layout', () => {
  it('separates mobile text tools from system handles and the context menu', () => {
    const middle = { left: 110, width: 76, top: 218, bottom: 270 };
    const touch = selectionPopoverLayout(middle, 320, 511, true);
    const mouse = selectionPopoverLayout(middle, 1440, 900, false);
    expect(touch.placeBottom).toBe(true);
    expect(touch.top).toBeGreaterThanOrEqual(middle.bottom + 32);
    expect(mouse.placeBottom).toBe(false);
    const low = selectionPopoverLayout({ ...middle, top: 360, bottom: 426 }, 320, 511, true);
    expect(low.placeBottom).toBe(false);
    expect(low.top + 110).toBeLessThanOrEqual(360 - 68);
    const high = selectionPopoverLayout({ ...middle, top: 32, bottom: 60 }, 320, 511, true);
    expect(high.top).toBeGreaterThanOrEqual(60 + 84);
  });

  it.each([[320, 511], [680, 294], [480, 264], [390, 844], [1440, 900]])(
    'keeps the entire annotation toolbar inside %i × %i even for full-page selections',
    (width, height) => {
      for (const edge of [0, width - 8]) {
        const layout = selectionPopoverLayout({ left: edge, width: 8, top: 1, bottom: height }, width, height, true);
        expect(layout.top).toBeGreaterThanOrEqual(10);
        expect(layout.top + 110).toBeLessThanOrEqual(height - 10);
        expect(layout.left).toBeGreaterThanOrEqual(10);
        expect(layout.left + Math.min(314, width - 20)).toBeLessThanOrEqual(width - 10);
      }
    },
  );

  it('keeps small warm labels legible on cards, canvas and raised surfaces', () => {
    for (const palette of [dawnPalette, obsidianPalette]) {
      const foreground = palette.isDark ? palette.warm : palette.warmDeep;
      const backgrounds = [palette.surface, palette.canvas, palette.surfaceSubtle];
      if (!palette.isDark) backgrounds.push(palette.warmSoft);
      for (const bg of backgrounds) {
        expect(computeContrastRatio(bg, foreground)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it.each([0, 8, 12, 20, 34, 48])('keeps the last action above the floating tabs for bottom inset %i', bottom => {
    const barAndSafeArea = MOBILE_TAB_BAR_HEIGHT + Math.max(bottom, 12);
    expect(tabContentInset(false, bottom) - barAndSafeArea).toBe(20);
    expect(tabContentInset(true, bottom)).toBe(32 + bottom);
  });

  it.each([[480, 320], [500, 350], [568, 320], [680, 350], [812, 375], [844, 390], [932, 430]])(
    'keeps the dial dock compact and the full waveform within its column at %i × %i',
    (width, height) => {
      const layout = callHomeLayout(width, height);
      expect(layout).toMatchObject({ columns: true, landscape: true, compactDock: true });
      expect(layout.columnDiameter).toBeGreaterThanOrEqual(64);
      expect(2 * layout.columnDiameter * 1.9 + layout.gap + 64).toBeLessThanOrEqual(width);
    },
  );

  it('separates portrait phones and tablets from a desktop or landscape layout', () => {
    expect(callHomeLayout(320, 568)).toMatchObject({ columns: false, compactDock: true });
    expect(callHomeLayout(360, 780)).toMatchObject({ columns: false, compactDock: true });
    expect(callHomeLayout(375, 667)).toMatchObject({ columns: false, compactDock: true });
    expect(callHomeLayout(390, 844)).toMatchObject({ columns: false, compactDock: false });
    expect(callHomeLayout(768, 1024).columns).toBe(false);
    expect(callHomeLayout(840, 640)).toMatchObject({ columns: true, landscape: false });
    expect(callHomeLayout(1440, 900).columnDiameter).toBe(212);
    expect(callHomeLayout(0, 0).columnDiameter).toBe(0);
  });

  it.each([0, 120, 190, 274, 350, 390, 500, 568, 800, 1024])(
    'fits the modal and its safe areas within a %i pixel viewport',
    height => {
      for (const wide of [true, false]) {
        const { short, topGap, bottomGap, maxHeight } = sheetMetrics(height, 0.86, wide, 42, 34);
        expect(topGap).toBeGreaterThanOrEqual(46);
        expect(bottomGap).toBe(wide ? 38 : 0);
        const room = Math.max(0, height - topGap - bottomGap);
        expect(maxHeight).toBeLessThanOrEqual(room);
        expect(maxHeight).toBeGreaterThanOrEqual(0);
        if (short) expect(maxHeight).toBe(room);
      }
    },
  );

  it('counts only keyboard occlusion while editing and accounts for a panned viewport', () => {
    const viewport = { height: 455, scale: 1, offsetTop: 0 };
    expect(webKeyboardInset(844, viewport, true)).toBe(389);
    expect(webKeyboardInset(844, { ...viewport, offsetTop: 40 }, true)).toBe(349);
    expect(webKeyboardInset(844, viewport, false)).toBe(0);
    expect(webKeyboardInset(844, { ...viewport, scale: 1.5 }, true)).toBe(0);
    expect(webKeyboardInset(844, { ...viewport, height: 784 }, true)).toBe(0);
    expect(webKeyboardInset(455, viewport, true)).toBe(0);
    expect(webKeyboardInset(844, null, true)).toBe(0);
  });
});
