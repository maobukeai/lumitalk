import { describe, expect, it } from 'vitest';
import {
  buildBookShelf, computeLibraryStats, resolveContinueLearning, updateBookReadingProgress,
  type BookReadingProgressEntry,
} from '../../src/domain/libraryEngine';
import type { KnowledgeItem } from '../../src/domain/types';
import { TEST_SAMPLE_KNOWLEDGE_ITEMS } from '../helpers/sampleBooks';

const cards: KnowledgeItem[] = Array.from({ length: 24 }, (_, index) => ({
  ...TEST_SAMPLE_KNOWLEDGE_ITEMS[0]!, id: 'c' + index, bookId: 'one', bookTitle: '小河',
  chapterId: 'ch-' + Math.floor(index / 3), chapterIndex: Math.floor(index / 3) + 1,
  sectionIndex: index % 3 + 1, chapterTitle: '第' + (Math.floor(index / 3) + 1) + '章',
  localOnly: index % 2 === 0, mastery: index % 5 === 0 ? 'mastered' : 'new',
  title: index === 0 ? '版权页' : '第' + (index + 1) + '节',
}));

function rebuild(progress?: BookReadingProgressEntry, items = cards) {
  return buildBookShelf(items, [], progress ? { one: progress } : {})[0]!;
}

describe('书架阅读进度更新', () => {
  it('换章、补读、重读、全部读完和旧备份还原后，结果与完整重建一致', () => {
    const all = cards.map(item => item.id);
    const first = [' c0 ', 'c0', 'c1', 'c2', 'missing', ''];
    let previous: BookReadingProgressEntry | undefined;
    let current = rebuild();
    const sequence: BookReadingProgressEntry[] = [
      { completedCardIds: first }, { completedCardIds: first, cardId: 'c13' },
      { completedCardIds: first, cardId: 'c23' }, { completedCardIds: first, cardId: 'removed' },
      { completedCardIds: all, cardId: 'c20' }, { completedCardIds: all, cardId: '' },
      { completedCardIds: ['c22', 'c7', 'c0', 'c19'], cardId: ' c7 ' },
      { cardId: 'c11' }, { cardId: 'c11' }, {}, { completedCardIds: ['missing'] },
    ];
    for (const entry of sequence) {
      const next = updateBookReadingProgress(current, entry, previous);
      expect(next).toEqual(rebuild(entry));
      expect(current).toEqual(rebuild(previous));
      for (const chapter of [next.continueChapter, next.practiceChapter, next.readingContinueChapter]) {
        if (chapter) expect(next.chapters.some(item => item === chapter)).toBe(true);
      }
      current = next;
      previous = entry;
    }
  });

  it('只换位置时保留目录，完成一节时只更新对应章节，封面与练习目标不变', () => {
    const p1 = { cardId: 'c0', completedCardIds: ['c0'] };
    const before = { ...rebuild(p1), coverUri: 'file:///custom.png', sourceCoverUri: 'file:///source.png' };
    const p2 = { ...p1, cardId: 'c15' };
    const moved = updateBookReadingProgress(before, p2, p1);
    expect(moved.chapters).toBe(before.chapters);
    expect(moved.practiceCard).toBe(before.practiceCard);
    const marked = updateBookReadingProgress(moved, { ...p2, completedCardIds: ['c0', 'c15'] }, p2);
    expect(marked.coverUri).toBe(before.coverUri);
    expect(marked.sourceCoverUri).toBe(before.sourceCoverUri);
    expect(marked.chapters.filter((item, i) => item !== before.chapters[i])).toEqual([marked.chapters[5]]);
    expect(marked.chapters[5]?.cards).toBe(before.chapters[5]?.cards);
    expect(moved.readCardsCount).toBe(1);
    expect(marked.readCardsCount).toBe(2);
  });

  it('继续阅读的百分比排除重复和已经移走的卡片，不将临近读完取整为完成', () => {
    const before = rebuild();
    const entry = { cardId: 'c23', completedCardIds: [...cards.slice(0, 23).map(c => c.id), 'missing', 'c2', ' c1 '] };
    expect(resolveContinueLearning([before], 'c23', { one: entry })?.progressPercent).toBe(95);
    expect(resolveContinueLearning([before], 'c23', { one: { ...entry, completedCardIds: [' c3 '] } })?.progressPercent).toBe(4);
  });

  it('统计同源分组、内置卡片、散记与空书架时遵循同一套归书规则', () => {
    const items: KnowledgeItem[] = [
      ...cards, { ...cards[0]!, id: 'a', bookId: ' ', sourceGroupId: ' one ' },
      { ...cards[1]!, id: 'b', bookId: undefined, sourceGroupId: ' group ' },
      { ...cards[2]!, id: 'c', bookId: undefined, sourceGroupId: 'group' },
      { ...cards[3]!, id: 'd', bookId: undefined, sourceGroupId: null, source: 'builtin' },
      { ...cards[4]!, id: 'e', bookId: undefined, sourceGroupId: null, source: 'user' },
    ];
    for (const sample of [[], items, items.slice(24)]) {
      expect(computeLibraryStats(sample, '2026-12-18').totalBooks).toBe(buildBookShelf(sample).length);
    }
  });
});
