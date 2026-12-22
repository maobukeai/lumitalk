import { describe, expect, it } from 'vitest';
import {
  buildVideoCategoryGroups,
  findVideoCategoryGroupId,
} from '../../src/application/videoCategoryGroups';
import type { MacCmsCategory } from '../../src/infrastructure/video/macCmsClient';

describe('videoCategoryGroups', () => {
  const sampleVodCategories: MacCmsCategory[] = [
    { id: '1', label: '电影' },
    { id: '2', label: '连续剧' },
    { id: '3', label: '综艺' },
    { id: '4', label: '动漫' },
    { id: '6', label: '动作片', parentId: '1' },
    { id: '7', label: '喜剧片', parentId: '1' },
    { id: '8', label: '科幻片', parentId: '1' },
    { id: '13', label: '国产剧', parentId: '2' },
    { id: '14', label: '香港剧', parentId: '2' },
    { id: '15', label: '韩国剧', parentId: '2' },
    { id: '25', label: '大陆综艺', parentId: '3' },
    { id: '26', label: '港台综艺', parentId: '3' },
    { id: '29', label: '国产动漫', parentId: '4' },
    { id: '30', label: '日韩动漫', parentId: '4' },
    { id: '40', label: '体育' },
    { id: '41', label: 'NBA' },
    { id: '45', label: '爽文短剧' },
    { id: '46', label: '年代穿越' },
    { id: '47', label: '古装仙侠' },
    { id: '99', label: '未分类' },
  ];

  it('groups large VOD category lists into clean semantic top-level tabs without dropping any item', () => {
    const res = buildVideoCategoryGroups(sampleVodCategories);
    expect(res.useGroups).toBe(true);
    expect(res.groups.map((g) => g.label)).toEqual([
      '电影',
      '剧集',
      '综艺',
      '动漫',
      '微短剧',
      '体育',
      '其他',
    ]);

    const totalItems = res.groups.reduce((sum, g) => sum + g.items.length, 0);
    expect(totalItems).toBe(sampleVodCategories.length);

    // Umbrella categories are hoisted to index 0 and used as primaryCategoryId
    const movie = res.groups.find((g) => g.id === 'movie')!;
    expect(movie.primaryCategoryId).toBe('1');
    expect(movie.items[0]!.label).toBe('电影');

    const drama = res.groups.find((g) => g.id === 'drama')!;
    expect(drama.primaryCategoryId).toBe('2');
    expect(drama.items.map((i) => i.label)).toEqual(['连续剧', '国产剧', '香港剧', '韩国剧']);

    const shortDrama = res.groups.find((g) => g.id === 'short')!;
    expect(shortDrama.primaryCategoryId).toBe('45');
    expect(shortDrama.items.map((i) => i.label)).toEqual(['爽文短剧', '年代穿越', '古装仙侠']);
  });

  it('keeps flat single-row mode when category count is small (<= 7)', () => {
    const small: MacCmsCategory[] = [
      { id: '1', label: '电影' },
      { id: '2', label: '连续剧' },
      { id: '3', label: '综艺' },
      { id: '4', label: '动漫' },
    ];
    const res = buildVideoCategoryGroups(small);
    expect(res.useGroups).toBe(false);
    expect(res.groups).toEqual([]);
  });

  it('falls back to flat mode if all categories belong to a single vertical bucket', () => {
    const pureShort: MacCmsCategory[] = [
      { id: '1', label: '爽文短剧' },
      { id: '2', label: '现代都市' },
      { id: '3', label: '脑洞悬疑' },
      { id: '4', label: '年代穿越' },
      { id: '5', label: '古装仙侠' },
      { id: '6', label: '反转爽剧' },
      { id: '7', label: '女频恋爱' },
      { id: '8', label: '成长逆袭' },
    ];
    const res = buildVideoCategoryGroups(pureShort);
    expect(res.useGroups).toBe(false);
    expect(res.groups).toEqual([]);
  });

  it('supports live TV channel category grouping and reverse group lookup', () => {
    const liveCats: MacCmsCategory[] = [
      { id: '1', label: 'CCTV-1' },
      { id: '2', label: '央视频道' },
      { id: '3', label: '湖南卫视' },
      { id: '4', label: '浙江卫视' },
      { id: '5', label: '影院轮播' },
      { id: '6', label: 'NBA体育' },
      { id: '7', label: '少儿频道' },
      { id: '8', label: '广东珠江' },
    ];
    const res = buildVideoCategoryGroups(liveCats, { live: true });
    expect(res.useGroups).toBe(true);
    expect(res.groups.map((g) => g.label)).toEqual([
      '央视',
      '卫视',
      '影视',
      '体育',
      '少儿',
      '地方/其他',
    ]);
    expect(findVideoCategoryGroupId(res.groups, '4')).toBe('satellite');
    expect(findVideoCategoryGroupId(res.groups, '8')).toBe('other');
    expect(findVideoCategoryGroupId(res.groups, null)).toBeNull();
  });
});
