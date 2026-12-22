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
export function getChineseAnimationMarketShortcuts(
  offered: readonly CuratedSourcePreset[]
): VideoMarketShortcut[] {
  const offeredByKey = new Map(offered.map((preset) => [getSourceCatalogKey(preset), preset]));
  return CURATED_VIDEO_SOURCE_PRESETS.flatMap((displayPreset) => {
    if (displayPreset.categoryId !== 'video_cn_animation' ||
      displayPreset.adapterStatus !== 'ready' || displayPreset.showInMarket !== false) {
      return [];
    }
    const catalog = new URL(displayPreset.catalogUrl);
    const categoryId = catalog.searchParams.get('t');
    if (!categoryId || !/^[1-9]\d*$/.test(categoryId)) return [];
    catalog.searchParams.delete('t');
    const sourcePreset = offeredByKey.get(getSourceCatalogKey({ mediaKind: 'video', catalogUrl: catalog.href }));
    if (sourcePreset?.categoryId !== 'video_cn_vod' || sourcePreset.adapterStatus !== 'ready') return [];
    return [{ displayPreset, sourcePreset, categoryId }];
  });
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
