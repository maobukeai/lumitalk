import { describe, expect, it } from 'vitest';
import { chapterStart, finishedSection, resumeLocation } from '../../src/domain/readingAnchor';
import { buildVirtualFoliateBook } from '../../src/components/reader/foliateBookAdapter';
import type { KnowledgeItem } from '../../src/domain/types';

describe('分页续读与已读', () => {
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
    const para = { firstChild: { nodeType: 3, textContent: '分成很多页的文字' } };
    const range = { start: -1, setStart(_: unknown, start: number) { this.start = start; }, setEnd() {} };
    const doc = { getElementById: (id: string) => id === 'p-3' ? para : null, createRange: () => range } as unknown as Document;
    const target = (paragraphIndex: number, offset: number) =>
      book.resolveHref(resumeLocation(card.id, { paragraphIndex, offset }))?.anchor(doc);
    expect(target(3, 4)).toBe(range);
    expect(range.start).toBe(4);
    expect(target(3, 100)).toBe(para);
    expect(target(9, 4)).toBe(0);
    expect(resumeLocation(card.id)).toBe('c1');
    expect(resumeLocation(card.id, { paragraphIndex: -1, offset: 0 })).toBe('c1');
  });
});
