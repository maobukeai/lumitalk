import { describe, expect, it } from 'vitest';
import { buildWebnovelTocEntries } from '../../src/domain/webnovelDirectory';
import { readerChapterLabel, readerTocRows, rowWindow } from '../../src/components/reader/tocRows';

function card(id: string, title: string, sectionTitle = '') {
  return { id, title, sectionTitle, summary: '', coreMechanism: '', lifeCase: '',
    commonPitfall: '', exampleDialogue: '', mantra: '', localOnly: true };
}

const chapters = [
  { chapterId: 'one', chapterIndex: 1, chapterTitle: '渡口', cards: [
    card('a', '渡口 · 雨中'), card('b', '清晨', 'Lamp 2'), card('c', '渡口'),
  ] },
  { chapterId: 'three', chapterIndex: 3, chapterTitle: '山里', cards: [card('d', '山里 · 第 1 / 1 节')] },
];
const directory = { totalChapters: 3, chapters: [
  { index: 1, title: '渡口' }, { index: 2, title: '河岸 2' }, { index: 3, title: '山里' },
] };
const entries = buildWebnovelTocEntries(chapters, directory);
const rows = (filter = '', open = false, reverse = false) =>
  readerTocRows(entries, { one: open }, new Set(['a', 'c']), filter, reverse);

describe('阅读器长篇目录', () => {
  it('保留在线章的原序号和已读小节计数，倒序只改变章序', () => {
    expect(rows()).toMatchObject([
      { kind: 'chapter', title: '渡口', expanded: false, badge: '2/3节' },
      { kind: 'pending', title: '河岸 2', index: 2 },
      { kind: 'section', title: '山里', id: 'd', nested: false },
    ]);
    expect(rows('', true, true).map(r => r.key)).toEqual([
      'section:d', 'pending:2', 'chapter:one', 'section:a', 'section:b', 'section:c',
    ]);
    expect(rows('', true).slice(1, 4)).toMatchObject([
      { title: '雨中', last: false }, { title: '清晨', last: false }, { title: '第 3 / 3 节', last: true },
    ]);
  });

  it('筛选支持同章跨字段组合，自动展开且不会留下空标题或其他小节', () => {
    expect(rows('渡口　Ｌａｍｐ ２')).toMatchObject([
      { kind: 'chapter', expanded: true, badge: '2/3节' },
      { kind: 'section', title: '清晨', nested: true, last: true },
    ]);
    expect(rows('渡口')).toHaveLength(4);
    expect(rows('河岸 ２')).toMatchObject([{ kind: 'pending', index: 2 }]);
    expect(rows('渡口 山里')).toEqual([]);
    expect(rows('　')).toEqual(rows());
    expect(rows()[0]).toMatchObject({ expanded: false });
  });

  it('单节简化冗余编号，保留有意义的副标题', () => {
    expect(readerChapterLabel('渡口', '渡口 · 第 1 / 1 节')).toBe('渡口');
    expect(readerChapterLabel('渡口', '渡口 — 小船')).toBe('渡口 — 小船');
    expect(readerChapterLabel(' ', ' 过桥 ')).toBe('过桥');
    expect(readerChapterLabel('渡口', '渡口')).toBe('渡口');
  });

  it('视口只保留有限的前后缓冲，首尾越界和不足一屏也能正确定位', () => {
    expect(rowWindow(0, 1, 12)).toEqual({ start: 0, end: 0 });
    expect(rowWindow(3, -2, 12)).toEqual({ start: 0, end: 3 });
    expect(rowWindow(20000, 19996, 14)).toEqual({ start: 19962, end: 20000 });
    for (const first of [-1, 0, 3.5, 19, 1700.5, 9800, 19990]) {
      const { start, end } = rowWindow(20000, first, 14.4);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(start).toBeLessThanOrEqual(Math.max(0, Math.floor(first)));
      expect(end).toBeGreaterThanOrEqual(Math.min(20000, Math.ceil(first + 14.4)));
      expect(end - start).toBe(39);
    }
  });
});
