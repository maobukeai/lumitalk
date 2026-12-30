import { describe, expect, it } from 'vitest';
import { comicDirectoryLabel, comicDirectoryRows } from '../../src/components/reader/useComicDirectory';
import type { WeReadFlatSection } from '../../src/components/reader/WeReadFoliateReader';

const sections = Array.from({ length: 1000 }, (_, globalIndex) => ({
  globalIndex,
  card: { id: 'vol-' + globalIndex, title: '访客', chapterTitle: globalIndex % 2 ? '邮局' : '公园',
    sectionTitle: 'Part ' + (globalIndex + 1), rawSourceText: '不应参与查找的图片清单' },
} as WeReadFlatSection));
describe('漫画目录', () => {
  it('不筛选时直接使用原列表，搜索只匹配标题和话数', () => {
    expect(comicDirectoryRows(sections, '　', null)).toBe(sections);
    expect(comicDirectoryRows(sections, '１０００　pARt 邮局', null)).toEqual([sections[999]]);
    expect(comicDirectoryRows(sections, '清单', null)).toHaveLength(0);
    expect(comicDirectoryRows(sections, '邮局', new Set())).toHaveLength(0);
  });
  it('组合书签和多词筛选后仍保留跳转所需的原始引用和位置', () => {
    const marks = new Set(['vol-9', 'vol-21', 'vol-30']);
    const hits = comicDirectoryRows(sections, '访客 邮局', marks);
    expect(hits.map(s => s.globalIndex)).toEqual([9, 21]);
    expect(hits[1]).toBe(sections[21]);
    expect(comicDirectoryLabel(hits[1]!)).toBe('邮局');
    expect(comicDirectoryLabel({ ...hits[1]!, card:{...hits[1]!.card, title:'', chapterTitle:''} })).toBe('第 22 话');
  });
});
