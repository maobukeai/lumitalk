import { describe, expect, it } from 'vitest';
import {
  chapterStart, finishedSection, readerPagePercent, readingAnchor, resumeLocation, shelfReadingStatus,
} from '../../src/domain/readingAnchor';
import { buildVirtualFoliateBook } from '../../src/components/reader/foliateBookAdapter';
import type { KnowledgeItem } from '../../src/domain/types';

describe('分页续读与已读', () => {
  it('漫画显示本话实际页码，条长按全书位置计算，不会提前显示读完', () => {
    const book = { readProgressPercent: 0, totalCards: 2 };
    const saved = { cardId: 'second' };
    const current = { sectionIndex: 1, pageIndex: 11, totalPages: 96 };
    expect(shelfReadingStatus(book, saved, current)).toEqual({ percent: 56, label: '12/96 页' });
    expect(shelfReadingStatus(book, saved, { ...current, pageIndex: 94 }).percent).toBe(99);
    expect(shelfReadingStatus(book, saved, { ...current, pageIndex: 95 }).percent).toBe(100);
    expect(shelfReadingStatus(book, saved, { ...current, pageIndex: 98 }).label).toBe('阅读中');
  });
  it('单独保存阅读器的页进度，不把跳到最后一页当作完成全部小节', () => {
    const book = { readProgressPercent: 0, totalCards: 2 };
    const saved = { cardId: 'c2', ...readingAnchor({
      paragraphIndex: 8, offset: 27, pagePercent: readerPagePercent(1), sectionCount: 2,
    }) };
    expect(shelfReadingStatus(book, saved)).toEqual({ percent: 100, label: '读到 100%' });
    expect(book.readProgressPercent).toBe(0);
    expect(shelfReadingStatus({ ...book, totalCards: 3 }, saved)).toEqual({ percent: 0, label: '阅读中' });
    expect(shelfReadingStatus(book).label).toBe('未开始');
    expect(shelfReadingStatus(book, { cardId: 'c1' }).label).toBe('阅读中');
    expect(shelfReadingStatus({ ...book, readProgressPercent: 50 }, { cardId: 'c1' }).label).toBe('已读 50%');
  });

  it('兼容旧存档，过滤无效百分比，首屏保留进度但仍从节首打开', () => {
    const location = { paragraphIndex: 3, offset: 27 };
    expect(readingAnchor(location)).toEqual({ readingAnchor: location });
    expect([readerPagePercent(0.003), readerPagePercent(0.432), readerPagePercent(1)]).toEqual([1, 43, 100]);
    for (const fraction of [0, -0.1, 1.1, NaN, Infinity]) expect(readerPagePercent(fraction)).toBeUndefined();
    for (const pagePercent of [0, 3.5, 101, NaN, Infinity, '43']) {
      expect(readingAnchor({ ...location, pagePercent, sectionCount: 2 })).toEqual({ readingAnchor: location });
    }
    const top = { paragraphIndex: 0, offset: 0 };
    expect(readingAnchor(top)).toEqual({});
    const first = readingAnchor({ ...top, pagePercent: 8, sectionCount: 2 }).readingAnchor;
    expect(first?.pagePercent).toBe(8);
    expect(resumeLocation('c1', first)).toBe('c1');
  });

  it('第一章、稀疏章节和旧版从头开始的链接', () => {
    const chapters = [1, 500].map(chapterIndex => ({ chapterIndex, cards: [{ id: 'c' + chapterIndex }] }));
    expect([0, 1, 2, 500, null].map(index => chapterStart(chapters, index)))
      .toEqual(['c1', 'c1', '', 'c500', '']);
  });

  it('只自然向前翻到相邻小节时记为完成', () => {
    expect(finishedSection(0, 1, false)).toBe(true);
    expect(finishedSection(0, 1, true)).toBe(false);
    expect(finishedSection(0, 4, false)).toBe(false);
    expect(finishedSection(2, 1, false)).toBe(false);
    expect(finishedSection(-1, 0, false)).toBe(false);
  });

  it('恢复到同段内的字符，段落已变短时回退到段首，段落丢失时回到节首', () => {
    const card = { id: 'c1', title: '章' } as KnowledgeItem;
    const chapter = { chapterId: 'a', chapterIndex: 1, chapterTitle: '章', cards: [card] };
    const book = buildVirtualFoliateBook({
      id: 'test', title: 'test', author: '', chapters: [chapter],
      sections: [{ card, chapter, globalIndex: 0, indexInChapter: 0 }],
    });
    const nodes = [{ nodeValue: '分成很多页的文字' }, { nodeValue: '🙂结尾' }];
    const range = {
      start: -1, end: -1,
      setStart(_: unknown, start: number) { this.start = start; },
      setEnd(_: unknown, end: number) { this.end = end; },
    };
    const doc = {
      getElementById: (id: string) => id === 'p-3' ? para : null,
      createRange: () => range,
      createTreeWalker: () => {
        const iterator = nodes.values();
        return { nextNode: () => iterator.next().value ?? null };
      },
    } as unknown as Document;
    const para = { ownerDocument: doc };
    const target = (paragraphIndex: number, offset: number) =>
      book.resolveHref(resumeLocation(card.id, { paragraphIndex, offset }))?.anchor(doc);
    expect(target(3, 4)).toBe(range);
    expect(range.start).toBe(4);
    expect(range.end).toBe(5);
    expect(target(3, 8)).toBe(range);
    expect(range.start).toBe(0);
    expect(range.end).toBe(2);
    expect(target(3, 100)).toBe(para);
    expect(target(9, 4)).toBe(0);
    expect(resumeLocation(card.id)).toBe('c1');
    expect(resumeLocation(card.id, { paragraphIndex: -1, offset: 0 })).toBe('c1');
  });
});
