import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildWebHorizontalFadeMask,
  computeHorizontalChipCenterX,
  computeHorizontalRailEdgeState,
  resolveHorizontalWheelDelta,
} from '../../src/components/store/horizontalChipRailLogic';

describe('horizontalChipRailLogic', () => {
  it('detects left/right overflow boundaries accurately', () => {
    expect(
      computeHorizontalRailEdgeState({ scrollX: 0, viewportWidth: 360, contentWidth: 320 })
    ).toEqual({ canScrollLeft: false, canScrollRight: false });

    expect(
      computeHorizontalRailEdgeState({ scrollX: 0, viewportWidth: 320, contentWidth: 540 })
    ).toEqual({ canScrollLeft: false, canScrollRight: true });

    expect(
      computeHorizontalRailEdgeState({ scrollX: 100, viewportWidth: 320, contentWidth: 540 })
    ).toEqual({ canScrollLeft: true, canScrollRight: true });

    expect(
      computeHorizontalRailEdgeState({ scrollX: 220, viewportWidth: 320, contentWidth: 540 })
    ).toEqual({ canScrollLeft: true, canScrollRight: false });
  });

  it('builds dynamic CSS fade masks only on overflowing edges', () => {
    expect(buildWebHorizontalFadeMask(false, false)).toBeUndefined();
    expect(buildWebHorizontalFadeMask(false, true, 20)).toBe(
      'linear-gradient(90deg, #000 0%, #000 calc(100% - 20px), transparent 100%)'
    );
    expect(buildWebHorizontalFadeMask(true, false, 20)).toBe(
      'linear-gradient(90deg, transparent 0%, #000 20px, #000 100%)'
    );
    expect(buildWebHorizontalFadeMask(true, true, 20)).toBe(
      'linear-gradient(90deg, transparent 0%, #000 20px, #000 calc(100% - 20px), transparent 100%)'
    );
  });

  it('centers selected chips while clamping within scroll bounds', () => {
    expect(computeHorizontalChipCenterX({ x: 0, width: 60 }, 320, 600)).toBe(0);
    expect(computeHorizontalChipCenterX({ x: 260, width: 80 }, 320, 600)).toBe(140);
    expect(computeHorizontalChipCenterX({ x: 520, width: 80 }, 320, 600)).toBe(280);
    expect(computeHorizontalChipCenterX({ x: 100, width: 80 }, 400, 360)).toBe(0);
  });

  it('converts vertical mouse wheel into horizontal scroll and releases at boundaries', () => {
    expect(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: 60,
        scrollLeft: 0,
        scrollWidth: 300,
        clientWidth: 320,
      })
    ).toBeNull();

    expect(
      resolveHorizontalWheelDelta({
        deltaX: 40,
        deltaY: 10,
        scrollLeft: 20,
        scrollWidth: 600,
        clientWidth: 320,
      })
    ).toBeNull();

    expect(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: 80,
        scrollLeft: 0,
        scrollWidth: 600,
        clientWidth: 320,
      })
    ).toEqual({ nextScrollLeft: 80, shouldPreventDefault: true });

    expect(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: 80,
        scrollLeft: 280,
        scrollWidth: 600,
        clientWidth: 320,
      })
    ).toBeNull();

    expect(
      resolveHorizontalWheelDelta({
        deltaX: 0,
        deltaY: -60,
        scrollLeft: 0,
        scrollWidth: 600,
        clientWidth: 320,
      })
    ).toBeNull();
  });

  it('keeps store search category tags in a single horizontal rail on mobile', () => {
    const storeSource = fs.readFileSync(
      path.resolve(__dirname, '../../app/(tabs)/store.tsx'),
      'utf8'
    );
    expect(storeSource).toContain('testID="store-search-quick-tags"');
    const quickTagsStyle = storeSource.match(/quickTagsWrap:\s*\{[\s\S]*?\},/)?.[0] ?? '';
    expect(quickTagsStyle).toContain("flexWrap: 'nowrap'");
    expect(quickTagsStyle).not.toContain("flexWrap: 'wrap'");
    const quickChipStyle = storeSource.match(/quickTagChip:\s*\{[\s\S]*?\},/)?.[0] ?? '';
    expect(quickChipStyle).toContain('flexShrink: 0');
  });
});
