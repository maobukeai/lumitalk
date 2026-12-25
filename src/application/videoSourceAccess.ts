import {
  CURATED_DRAMA_SOURCE_PRESETS,
  CURATED_VIDEO_SOURCE_PRESETS,
  type CuratedSourcePreset,
  type VideoSourceResolution,
} from '../content/curatedBookSources';
import type { BookSourceAuthType, BookSourceMediaKind } from '../domain/types';
import type { MacCmsCategory, MacCmsVideo } from '../infrastructure/video/macCmsClient';
import { isMacCmsCatalogUrl } from '../infrastructure/video/macCmsClient';
import { isM3uPlaylistUrl } from '../infrastructure/video/m3uPlaylistClient';
import { isHuangguoCatalogUrl } from '../infrastructure/video/huangguoDramaSource';
import { isFanqieOfficialManjuCatalogUrl } from '../infrastructure/video/fanqieDramaSource';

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

const UNSAFE_DRAMA_CATEGORY_RE = /(?:擦边|福利|伦理|成人|色情|情色|三级|写真|理论片|18\+|nsfw)/iu;
const DRAMA_CATEGORY_MATCH_RE = /(?:短剧|爽剧|女频恋爱|反转爽剧|反转爽文|古装仙侠|年代穿越|穿越年代|脑洞悬疑|都市脑洞|现代都市|成长逆袭|甜宠|逆袭|战神|萌宝|赘婿|霸总|豪门|古风权谋|穿越重生|都市情感|漫剧|ai漫剧|ai短剧|动态漫|沙雕漫|有声动漫)/iu;
const GENERIC_NON_DRAMA_CATEGORY_RE = /(?:电影|连续剧|电视剧|国产剧|香港剧|港台剧|台湾剧|韩国剧|日韩剧|日本剧|欧美剧|海外剧|泰国剧|综艺|动漫|纪录片|体育)/u;

function isStreamMediaKind(mediaKind?: BookSourceMediaKind): mediaKind is 'video' | 'drama' {
  return mediaKind === 'video' || mediaKind === 'drama';
}

const videoPresetsByUrl = new Map(
  [...CURATED_VIDEO_SOURCE_PRESETS, ...CURATED_DRAMA_SOURCE_PRESETS].map((preset) => [
    `${preset.mediaKind}:${catalogKey(preset.catalogUrl)}`,
    preset,
  ])
);

function findVideoPreset(source: SavedVideoSource, allowEndpointFallback = true): CuratedSourcePreset | undefined {
  if (!isStreamMediaKind(source.mediaKind)) return undefined;
  try {
    const kind = source.mediaKind;
    return videoPresetsByUrl.get(`${kind}:${catalogKey(source.catalogUrl)}`) ??
      (allowEndpointFallback ? videoPresetsByUrl.get(`${kind}:${catalogKey(source.catalogUrl, false)}`) : undefined);
  } catch {
    return undefined;
  }
}

export function getCuratedVideoQuality(source: SavedVideoSource): CuratedSourcePreset['videoQuality'] {
  if (!isStreamMediaKind(source.mediaKind)) return undefined;
  const exact = findVideoPreset(source, false);
  if (exact) return exact.adapterStatus === 'ready' ? exact.videoQuality : undefined;
  // Keep the minimum playback requirement on custom categories of a verified endpoint.
  return findVideoPreset(source)?.adapterStatus === 'ready' ? 'hd' : undefined;
}

export function getCuratedVideoResolutions(source: SavedVideoSource): readonly VideoSourceResolution[] | undefined {
  if (!isStreamMediaKind(source.mediaKind)) return undefined;
  // A user-defined filter on a known endpoint has its own contents and sample quality.
  const preset = findVideoPreset(source, false);
  return preset?.adapterStatus === 'ready' ? preset.videoResolutions : undefined;
}

export function isCuratedChineseAnimationSource(source: SavedVideoSource): boolean {
  const categoryId = findVideoPreset(source, false)?.categoryId;
  return source.mediaKind === 'video' && (categoryId === 'video_cn_animation' || categoryId === 'video_jp_animation');
}

export function supportsVideoCatalogSortModes(catalogUrl: string | null | undefined): boolean {
  return Boolean(catalogUrl && isFanqieOfficialManjuCatalogUrl(catalogUrl));
}

export function hasPlayableVideoItems(items: readonly MacCmsVideo[]): boolean {
  return items.some((item) => item.lines.some((line) => line.episodes.length > 0));
}

/**
 * 短剧频道专用分类过滤：
 * 1. 强制剔除成人、擦边与福利等敏感类目；
 * 2. 仅保留 pinned t= 的子类目或短剧垂直题材类目，避免混入电影/电视剧/综艺等非短剧分类；
 * 3. 若命中唯一项且就是当前 pinned t= 本身（如非凡/百度 AI 单类目），返回空数组以省去冗余分类栏。
 */
export function filterDramaCategories(
  categories: readonly MacCmsCategory[],
  catalogUrl: string
): MacCmsCategory[] {
  let pinnedT: string | null = null;
  try {
    const t = new URL(catalogUrl.trim()).searchParams.get('t') ?? '';
    if (/^\d+$/.test(t) && Number.isSafeInteger(Number(t)) && Number(t) > 0) {
      pinnedT = String(Number(t));
    }
  } catch {
    pinnedT = null;
  }

  const safeCategories = categories.filter(
    (cat) => !cat.adult && !UNSAFE_DRAMA_CATEGORY_RE.test(cat.label)
  );
  if (isFanqieOfficialManjuCatalogUrl(catalogUrl)) {
    return safeCategories;
  }
  const directChildren = pinnedT
    ? safeCategories.filter((cat) => cat.parentId === pinnedT)
    : [];
  if (directChildren.length > 0) {
    return directChildren;
  }

  // 当源默认锁定在某个子类（如暴风/光速/虎牙的 AI 漫剧或题材子类）时，仅在同父级确实是纯短剧/漫剧集合（不含普通电视剧地区类）时展开全部题材。
  if (pinnedT) {
    const pinnedCat = safeCategories.find((cat) => cat.id === pinnedT);
    if (pinnedCat?.parentId && pinnedCat.parentId !== '0') {
      const siblings = safeCategories.filter((cat) => cat.parentId === pinnedCat.parentId);
      const hasGenericTvSibling = siblings.some((cat) => GENERIC_NON_DRAMA_CATEGORY_RE.test(cat.label));
      if (!hasGenericTvSibling && siblings.length >= 2) {
        return [pinnedCat, ...siblings.filter((cat) => cat.id !== pinnedCat.id)];
      }
    }
  }

  const matched = safeCategories.filter((cat) => {
    if (pinnedT && cat.id === pinnedT) return true;
    return DRAMA_CATEGORY_MATCH_RE.test(cat.label) && !GENERIC_NON_DRAMA_CATEGORY_RE.test(cat.label);
  });

  if (matched.length >= 2) {
    return matched;
  }
  if (matched.length === 1 && matched[0]!.id !== pinnedT) {
    return matched;
  }
  return [];
}

/**
 * 短剧关键词搜索时去掉默认锁定的 `?t=分类ID`，让搜索覆盖该站点全部分区（例如光速 AI 漫剧源可一并搜出都市/古装/爽剧分区里的热门短剧）。
 */
export function buildDramaSearchCatalogUrl(catalogUrl: string): string {
  const trimmed = catalogUrl.trim();
  try {
    const url = new URL(trimmed);
    url.searchParams.delete('t');
    return url.href;
  } catch {
    return trimmed;
  }
}

/**
 * 影视源若锁定了 `?t=分类ID`（如国漫分区源），当分区内关键词搜索无结果时，可回退到去掉 `t` 的全站搜索地址。
 */
export function buildVideoFallbackSearchCatalogUrl(catalogUrl: string): string | null {
  const trimmed = catalogUrl.trim();
  try {
    const url = new URL(trimmed);
    if (!url.searchParams.has('t')) return null;
    url.searchParams.delete('t');
    return url.href;
  } catch {
    return null;
  }
}

export function getVideoSourceAccess(source: SavedVideoSource): VideoSourceAccess {
  if (!isStreamMediaKind(source.mediaKind)) {
    return { canBrowse: false, adult: false, protocol: null };
  }

  const detectedProtocol: VideoSourceProtocol | null =
    isMacCmsCatalogUrl(source.catalogUrl) ||
    isHuangguoCatalogUrl(source.catalogUrl) ||
    isFanqieOfficialManjuCatalogUrl(source.catalogUrl)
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
