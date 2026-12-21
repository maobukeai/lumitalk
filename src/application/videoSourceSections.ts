import type { BookSourceConfig } from '../domain/types';
import {
  classifyVideoCategory,
  parsePublicVideoHttpUrl,
  type MacCmsCategory,
} from '../infrastructure/video/macCmsClient';
import { getVideoSourceAccess, isCuratedChineseAnimationSource } from './videoSourceAccess';

export type VideoSourceSection = 'vod' | 'anime' | 'variety' | 'live' | 'adult';

export const VIDEO_SECTION_LABELS: Record<VideoSourceSection, string> = {
  vod: '影视',
  anime: '动漫',
  variety: '综艺',
  live: '直播',
  adult: '18+',
};

type Source = Pick<BookSourceConfig, 'name' | 'catalogUrl' | 'mediaKind' | 'authType'>;
type Destination = { section: VideoSourceSection; categoryId: string | null };
type Genre = 'anime' | 'variety';

const ANIME = /动漫|動漫|动画|動畫|番剧|番劇|新番|国漫|國漫|日漫|卡通|\b(?:anime|animation)\b/iu;
const VARIETY = /综艺|綜藝|真人秀|脱口秀|脫口秀|\bvariety\b/iu;
const BROAD = /^(?:动漫片?|動漫片?|动画|動畫|番剧|番劇|综艺片?|綜藝片?|anime|animation|variety)(?:专区|專區|频道|頻道|分类|分類)?$/iu;
const DOMESTIC = /国产|國產|中国|中國|大陆|大陸|内地|內地|国漫|國漫|华语|華語/u;

// Some providers only label the parent, while others omit the hierarchy altogether.
function categorySection(category: MacCmsCategory, byId: Map<string, MacCmsCategory>): Genre | 'adult' | 'vod' {
  let current: MacCmsCategory | undefined = category;
  let genre: Genre | undefined;
  const visited = new Set<string>();
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    const label = current.label.trim().normalize('NFKC');
    if (current.adult || classifyVideoCategory([label], false) === 'adult') return 'adult';
    if (!genre && ANIME.test(label)) genre = 'anime';
    if (!genre && VARIETY.test(label)) genre = 'variety';
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return genre ?? 'vod';
}

function priority(category: MacCmsCategory, parents: Set<string>): number {
  const label = category.label.trim().normalize('NFKC');
  if (DOMESTIC.test(label) && ANIME.test(label)) return 5;
  if (BROAD.test(label)) return 4;
  if (parents.has(category.id)) return 3;
  if (DOMESTIC.test(label)) return 2;
  if (/日韩|日韓|日本|日漫|港台|台湾|台灣/u.test(label)) return 1;
  return 0;
}

/** Classify by actual directory labels. A source name or a show's title cannot establish a genre. */
export function getVideoSourceSections(source: Source, categories: readonly MacCmsCategory[]): Destination[] {
  const access = getVideoSourceAccess(source);
  if (!access.canBrowse) return [];
  if (access.protocol === 'm3u_iptv') return [{ section: 'live', categoryId: null }];
  if (access.adult) return [{ section: 'adult', categoryId: null }];
  if (isCuratedChineseAnimationSource(source)) return [{ section: 'anime', categoryId: null }];

  const byId = new Map(categories.map((category) => [category.id, category]));
  // MacCMS returns the site's complete directory even for a URL locked to one category.
  const rawId = parsePublicVideoHttpUrl(source.catalogUrl)?.searchParams.get('t')?.trim() ?? '';
  const id = /^\d+$/.test(rawId) ? Number(rawId) : 0;
  if (Number.isSafeInteger(id) && id > 0) {
    const pinned = byId.get(String(id));
    const section = pinned ? categorySection(pinned, byId) : 'vod';
    return [{ section, categoryId: section === 'anime' || section === 'variety' ? String(id) : null }];
  }

  const parents = new Set(categories.flatMap((category) => category.parentId ? [category.parentId] : []));
  const preferred = new Map<Genre, MacCmsCategory>();
  let hasVod = false;
  for (const category of categories) {
    const section = categorySection(category, byId);
    if (section === 'adult') continue;
    if (section === 'vod') {
      hasVod = true;
      continue;
    }
    const previous = preferred.get(section);
    if (!previous || priority(category, parents) > priority(previous, parents)) {
      preferred.set(section, category);
    }
  }

  const result: Destination[] = [];
  if (hasVod || !preferred.size) result.push({ section: 'vod', categoryId: null });
  for (const section of ['anime', 'variety'] as const) {
    const category = preferred.get(section);
    if (category) result.push({ section, categoryId: category.id });
  }
  return result;
}
