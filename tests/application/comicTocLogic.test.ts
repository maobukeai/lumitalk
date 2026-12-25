import { describe, expect, it } from 'vitest';
import {
  computeTocReadingProgressPct,
  estimateTocScrollOffset,
  filterAndOrderTocChapters,
  parseChapterBadgeAndTitle,
} from '../../src/components/reader/comicTocLogic';
import type { ComicPreviewChapter } from '../../src/infrastructure/bookSource/comicPreviewClient';

const SAMPLE_CHAPTERS: ComicPreviewChapter[] = [
  { id: 'c1', index: 0, title: '01 相遇之后', chapterNumber: '1' },
  { id: 'c2', index: 1, title: '02 兔兔帽几三则+戳手指', chapterNumber: '2' },
  { id: 'c3', index: 2, title: '第12话 雪人，雪人', chapterNumber: '12' },
  { id: 'c4', index: 3, title: '短篇1', chapterNumber: undefined },
];

describe('comicTocLogic (Scheme A dual-column floating TOC island)', () => {
  it('strips redundant leading numbers into a crisp badge + clean title', () => {
    expect(parseChapterBadgeAndTitle(SAMPLE_CHAPTERS[0]!, 0)).toEqual({
      badge: '01',
      cleanTitle: '相遇之后',
    });
    expect(parseChapterBadgeAndTitle(SAMPLE_CHAPTERS[1]!, 1)).toEqual({
      badge: '02',
      cleanTitle: '兔兔帽几三则+戳手指',
    });
    expect(parseChapterBadgeAndTitle(SAMPLE_CHAPTERS[2]!, 2)).toEqual({
      badge: '12',
      cleanTitle: '雪人，雪人',
    });
    expect(parseChapterBadgeAndTitle(SAMPLE_CHAPTERS[3]!, 3)).toEqual({
      badge: '04',
      cleanTitle: '短篇1',
    });
  });

  it('filters by search keyword (title or padded number) and supports asc/desc ordering', () => {
    const byKeyword = filterAndOrderTocChapters(SAMPLE_CHAPTERS, {
      query: '兔兔',
      rangeKey: 'all',
      order: 'asc',
    });
    expect(byKeyword.map((e) => e.chapter.id)).toEqual(['c2']);

    const byPaddedNum = filterAndOrderTocChapters(SAMPLE_CHAPTERS, {
      query: '01',
      rangeKey: 'all',
      order: 'asc',
    });
    expect(byPaddedNum.map((e) => e.chapter.id)).toEqual(['c1']);

    const reversed = filterAndOrderTocChapters(SAMPLE_CHAPTERS, {
      query: '',
      rangeKey: 'all',
      order: 'desc',
    });
    expect(reversed.map((e) => e.chapter.id)).toEqual(['c4', 'c3', 'c2', 'c1']);
  });

  it('computes reading progress percentage and scroll offsets cleanly', () => {
    expect(computeTocReadingProgressPct(0, 24)).toBe(4);
    expect(computeTocReadingProgressPct(8, 24)).toBe(38);
    expect(computeTocReadingProgressPct(23, 24)).toBe(100);
    expect(computeTocReadingProgressPct(0, 0)).toBe(0);

    expect(estimateTocScrollOffset(0, 'grid')).toBe(0);
    expect(estimateTocScrollOffset(8, 'grid')).toBe(128);
    expect(estimateTocScrollOffset(8, 'list')).toBe(344);
  });
});
