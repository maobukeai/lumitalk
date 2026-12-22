import { describe, expect, it } from 'vitest';
import { getChineseAnimationMarketShortcuts, getSavedShortcutDestination } from '../../src/application/videoMarketShortcuts';
import { getCuratedPresetsByMediaKind, getSourceCatalogKey, type CuratedSourcePreset } from '../../src/content/curatedBookSources';
import type { BookSourceConfig } from '../../src/domain/types';

function savedFrom(preset: CuratedSourcePreset): BookSourceConfig {
  return {
    id: preset.id,
    name: preset.name,
    catalogUrl: preset.catalogUrl,
    authType: preset.authType,
    mediaKind: preset.mediaKind,
    enabled: true,
    createdAt: '2026-12-22T00:00:00Z',
    updatedAt: '2026-12-22T00:00:00Z',
  };
}

describe('Chinese animation shortcuts in the video market', () => {
  it('links a verified full catalog and offers the healthy domestic category of a retired full catalog on its own', () => {
    const offered = getCuratedPresetsByMediaKind('video');
    const shortcuts = getChineseAnimationMarketShortcuts(offered);
    expect(shortcuts.map(({ sourcePreset, categoryId }) => [sourcePreset.id, categoryId])).toEqual([
      ['modu-vod', '1'],
    ]);
    expect(offered.some((preset) => preset.id === 'niuniu-domestic-animation')).toBe(true);
    expect(offered.some((preset) => preset.id === 'niuniu-vod')).toBe(false);
    for (const shortcut of shortcuts) {
      expect(offered).toContain(shortcut.sourcePreset);
      expect(offered).not.toContain(shortcut.displayPreset);
      expect(new URL(shortcut.sourcePreset.catalogUrl).searchParams.has('t')).toBe(false);
    }
  });

  it('opens an already saved source and keeps the bookmarked legacy source usable', () => {
    const [shortcut] = getChineseAnimationMarketShortcuts(getCuratedPresetsByMediaKind('video'));
    if (!shortcut) throw new Error('No animation shortcut');
    const legacy = savedFrom(shortcut.displayPreset);
    const complete = savedFrom(shortcut.sourcePreset);
    const saved = new Map([[getSourceCatalogKey(legacy), legacy]]);
    expect(getSavedShortcutDestination(shortcut, new Map())).toBeNull();
    expect(getSavedShortcutDestination(shortcut, saved)).toEqual({ source: legacy, categoryId: null });
    saved.set(getSourceCatalogKey(complete), complete);
    expect(getSavedShortcutDestination(shortcut, saved)).toEqual({ source: complete, categoryId: '1' });
  });
});
