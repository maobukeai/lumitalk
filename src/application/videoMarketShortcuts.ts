import {
  CURATED_VIDEO_SOURCE_PRESETS,
  getSourceCatalogKey,
  type CuratedSourcePreset,
} from '../content/curatedBookSources';
import type { BookSourceConfig } from '../domain/types';

interface VideoMarketShortcut {
  displayPreset: CuratedSourcePreset;
  sourcePreset: CuratedSourcePreset;
  categoryId: string;
}

/** Use the measured category's display metadata while saving the provider's full catalog. */
function getAnimationMarketShortcuts(
  offered: readonly CuratedSourcePreset[],
  targetCategory: 'video_cn_animation' | 'video_jp_animation',
  allowedHostCategories: readonly string[],
): VideoMarketShortcut[] {
  const offeredByKey = new Map(offered.map((preset) => [getSourceCatalogKey(preset), preset]));
  return CURATED_VIDEO_SOURCE_PRESETS.flatMap((displayPreset) => {
    if (displayPreset.categoryId !== targetCategory ||
      displayPreset.adapterStatus !== 'ready' || displayPreset.showInMarket !== false) {
      return [];
    }
    const catalog = new URL(displayPreset.catalogUrl);
    const categoryId = catalog.searchParams.get('t');
    if (!categoryId || !/^[1-9]\d*$/.test(categoryId)) return [];
    const baseCandidates: string[] = [];
    const withoutT = new URL(catalog.href);
    withoutT.searchParams.delete('t');
    baseCandidates.push(withoutT.href);
    for (const host of offered) {
      if (!allowedHostCategories.includes(host.categoryId) || host.adapterStatus !== 'ready') continue;
      const hostUrl = new URL(host.catalogUrl);
      if (hostUrl.origin === catalog.origin && hostUrl.pathname === catalog.pathname) {
        baseCandidates.push(host.catalogUrl);
      }
    }
    const sourcePreset = baseCandidates
      .map((url) => offeredByKey.get(getSourceCatalogKey({ mediaKind: 'video', catalogUrl: url })))
      .find((preset) => preset && allowedHostCategories.includes(preset.categoryId) && preset.adapterStatus === 'ready');
    if (!sourcePreset) return [];
    return [{ displayPreset, sourcePreset, categoryId }];
  });
}

export function getChineseAnimationMarketShortcuts(
  offered: readonly CuratedSourcePreset[]
): VideoMarketShortcut[] {
  return getAnimationMarketShortcuts(offered, 'video_cn_animation', ['video_cn_vod']);
}

export function getJapaneseAnimationMarketShortcuts(
  offered: readonly CuratedSourcePreset[]
): VideoMarketShortcut[] {
  return getAnimationMarketShortcuts(offered, 'video_jp_animation', ['video_cn_vod', 'video_cn_animation']);
}

export function getSavedShortcutDestination(
  shortcut: VideoMarketShortcut,
  existingByUrl: ReadonlyMap<string, BookSourceConfig>,
): { source: BookSourceConfig; categoryId: string | null } | null {
  const fullSource = existingByUrl.get(getSourceCatalogKey(shortcut.sourcePreset));
  if (fullSource) return { source: fullSource, categoryId: shortcut.categoryId };
  const legacySource = existingByUrl.get(getSourceCatalogKey(shortcut.displayPreset));
  return legacySource ? { source: legacySource, categoryId: null } : null;
}
