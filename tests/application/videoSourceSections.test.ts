import { describe, expect, it } from 'vitest';
import { getVideoSourceSections } from '../../src/application/videoSourceSections';
import { CURATED_VIDEO_SOURCE_PRESETS } from '../../src/content/curatedBookSources';
import type { MacCmsCategory } from '../../src/infrastructure/video/macCmsClient';

const source = {
  name: '综合片库',
  catalogUrl: 'https://catalog.example/api.php/provide/vod/?ac=detail',
  mediaKind: 'video',
  authType: 'none',
} as const;
const vod = { section: 'vod', categoryId: null };
const categories: readonly MacCmsCategory[] = [
  { id: '1', label: '电影' },
  { id: '2', label: '国产动漫', parentId: '6' },
  { id: '3', label: '日韩动漫', parentId: '6' },
  { id: '4', label: '大陆综艺', parentId: '5' },
  { id: '5', label: '綜藝' },
  { id: '6', label: '動漫' },
  { id: '7', label: '海外', parentId: '5' },
];

describe('video source sections', () => {
  it('prefers domestic animation and keeps the general variety destination in mixed catalogs', () => {
    expect(getVideoSourceSections(source, categories)).toEqual([
      vod,
      { section: 'anime', categoryId: '2' },
      { section: 'variety', categoryId: '5' },
    ]);
  });

  it('identifies curated domestic animation without refreshing the source and keeps the preset partition', () => {
    const preset = CURATED_VIDEO_SOURCE_PRESETS.find((entry) => entry.id === 'changzhang-domestic-animation')!;
    expect(getVideoSourceSections(preset, [])).toEqual([{ section: 'anime', categoryId: null }]);
    expect(getVideoSourceSections(preset, categories)).toEqual([{ section: 'anime', categoryId: null }]);
  });

  it('prefers domestic categories in flat catalogs and leaves out unrelated sections for dedicated sources', () => {
    expect(getVideoSourceSections(source, [
      { id: '10', label: '欧美动画' },
      { id: '11', label: '日韩番剧' },
      { id: '12', label: '国漫' },
    ])).toEqual([{ section: 'anime', categoryId: '12' }]);
    expect(getVideoSourceSections(source, [
      { id: '13', label: '港台綜藝' },
      { id: '14', label: '大陆真人秀' },
    ])).toEqual([{ section: 'variety', categoryId: '14' }]);
  });

  it('does not infer unverified sections from the display name', () => {
    expect(getVideoSourceSections({ ...source, name: '动漫综艺直播' }, [])).toEqual([vod]);
  });

  it('respects the category locked into a source URL even if the server sends the whole directory', () => {
    const pinned = (id: string) => getVideoSourceSections({
      ...source, catalogUrl: source.catalogUrl + '&t=' + id,
    }, categories);
    expect(pinned('002')).toEqual([{ section: 'anime', categoryId: '2' }]);
    expect(pinned('7')).toEqual([{ section: 'variety', categoryId: '7' }]);
    expect(pinned('1')).toEqual([vod]);
    expect(pinned('999')).toEqual([vod]);
  });

  it('keeps adult categories and their children out of ordinary genre shortcuts', () => {
    expect(getVideoSourceSections(source, [
      { id: '1', label: '电视剧' },
      { id: '2', label: '成人动漫' },
      { id: '3', label: '其他', adult: true },
      { id: '4', label: '综艺', parentId: '3' },
    ])).toEqual([vod]);
  });

  it('keeps live channels and adult providers separate even when their category names match', () => {
    const live = { ...source, catalogUrl: 'https://catalog.example/anime.m3u' };
    const adult = CURATED_VIDEO_SOURCE_PRESETS.find((entry) => entry.adult && entry.adapterStatus === 'ready')!;
    expect(getVideoSourceSections(live, categories)).toEqual([{ section: 'live', categoryId: null }]);
    expect(getVideoSourceSections(adult, categories)).toEqual([{ section: 'adult', categoryId: null }]);
  });
});
