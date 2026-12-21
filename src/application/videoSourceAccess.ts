import { CURATED_VIDEO_SOURCE_PRESETS, type CuratedSourcePreset, type VideoSourceResolution } from '../content/curatedBookSources';
import type { BookSourceAuthType, BookSourceMediaKind } from '../domain/types';
import { isMacCmsCatalogUrl } from '../infrastructure/video/macCmsClient';
import { isM3uPlaylistUrl } from '../infrastructure/video/m3uPlaylistClient';

export type VideoSourceProtocol = 'mac_cms' | 'm3u_iptv';

export interface VideoSourceAccess {
  canBrowse: boolean;
  adult: boolean;
  protocol: VideoSourceProtocol | null;
}

interface SavedVideoSource {
  catalogUrl: string;
  authType: BookSourceAuthType;
  mediaKind?: BookSourceMediaKind;
}

function catalogKey(rawUrl: string, includeCategory = true): string {
  const url = new URL(rawUrl.trim());
  const endpoint = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  const category = url.searchParams.get('t') ?? '';
  return includeCategory && /^\d+$/.test(category) && Number.isSafeInteger(Number(category)) && Number(category) > 0
    ? `${endpoint}?t=${Number(category)}`
    : endpoint;
}

const videoPresetsByUrl = new Map(
  CURATED_VIDEO_SOURCE_PRESETS.map((preset) => [catalogKey(preset.catalogUrl), preset])
);

function findVideoPreset(source: SavedVideoSource, allowEndpointFallback = true): CuratedSourcePreset | undefined {
  try {
    return videoPresetsByUrl.get(catalogKey(source.catalogUrl)) ??
      (allowEndpointFallback ? videoPresetsByUrl.get(catalogKey(source.catalogUrl, false)) : undefined);
  } catch {
    return undefined;
  }
}

export function getCuratedVideoQuality(source: SavedVideoSource): CuratedSourcePreset['videoQuality'] {
  if (source.mediaKind !== 'video') return undefined;
  const exact = findVideoPreset(source, false);
  if (exact) return exact.adapterStatus === 'ready' ? exact.videoQuality : undefined;
  // Keep the minimum playback requirement on custom categories of a verified endpoint.
  return findVideoPreset(source)?.adapterStatus === 'ready' ? 'hd' : undefined;
}

export function getCuratedVideoResolutions(source: SavedVideoSource): readonly VideoSourceResolution[] | undefined {
  if (source.mediaKind !== 'video') return undefined;
  // A user-defined filter on a known endpoint has its own contents and sample quality.
  const preset = findVideoPreset(source, false);
  return preset?.adapterStatus === 'ready' ? preset.videoResolutions : undefined;
}

export function isCuratedChineseAnimationSource(source: SavedVideoSource): boolean {
  return source.mediaKind === 'video' && findVideoPreset(source, false)?.categoryId === 'video_cn_animation';
}

export function getVideoSourceAccess(source: SavedVideoSource): VideoSourceAccess {
  if (source.mediaKind !== 'video') {
    return { canBrowse: false, adult: false, protocol: null };
  }

  const detectedProtocol: VideoSourceProtocol | null = isMacCmsCatalogUrl(source.catalogUrl)
    ? 'mac_cms'
    : isM3uPlaylistUrl(source.catalogUrl)
      ? 'm3u_iptv'
      : null;

  if (!detectedProtocol) {
    return { canBrowse: false, adult: false, protocol: null };
  }

  const preset = findVideoPreset(source);
  const canBrowse = source.authType === 'none' && (
    !preset || (
      preset.adapterStatus === 'ready' &&
      Boolean(preset.videoQuality) &&
      (preset.videoProtocol === 'mac_cms' || preset.videoProtocol === 'm3u_iptv') &&
      preset.videoProtocol === detectedProtocol
    )
  );

  return {
    adult: preset?.adult === true,
    canBrowse,
    protocol: canBrowse ? detectedProtocol : null,
  };
}
