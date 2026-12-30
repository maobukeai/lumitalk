import { describe, expect, it } from 'vitest';
import { buildDailyStudyQueue, buildReviewSchedule, isDueForReview } from '../../src/domain/knowledgeEngine';
import { computeLibraryStats } from '../../src/domain/libraryEngine';
import type { KnowledgeItem } from '../../src/domain/types';
import { TEST_SAMPLE_KNOWLEDGE_ITEMS } from '../helpers/sampleBooks';

type Entry = Pick<KnowledgeItem, 'id' | 'mastery' | 'nextReviewAt'>;
function card(id: string, nextReviewAt: string | null, mastery: Entry['mastery'] = 'learning'): Entry {
  return { id, nextReviewAt, mastery };
}

describe('Review schedule on the bookshelf', () => {
  const practice = (id: string, date: string | null): KnowledgeItem => ({
    ...TEST_SAMPLE_KNOWLEDGE_ITEMS[0]!, ...card(id, date),
  });

  it('同日按条目编号排序，优先抽未见项，全见过按上次出现时间循环', () => {
    const todayDate = '2028-03-01';
    const items = [
      practice('c', todayDate), practice('b', '2028-02-29'), practice('a', '2028-02-29'),
      practice('d', '2028-03-02'), practice('e', null),
    ];
    const pick = (...excludeDueIds: string[]) => buildDailyStudyQueue({ todayDate, items, excludeDueIds })[0]!;
    expect(pick().item.id).toBe('a');
    expect(pick().reason).toContain('1 天');
    expect(pick(' a ', 'missing').item.id).toBe('b');
    expect(pick('a', 'b', '  ').item.id).toBe('c');
    expect(pick('a', 'c', 'b', 'a').item.id).toBe('c');
    expect(pick('c', 'b', 'a', 'c', 'a', 'missing').item.id).toBe('b');
    expect(buildDailyStudyQueue({ todayDate, items: items.slice(0, 1), excludeDueIds: ['c'] })[0]!.item.id).toBe('c');
  });

  it('复用日期时仍检查非法日期，未来与未安排项不算到期', () => {
    const todayDate = '2027-03-01';
    const items = [practice('a', todayDate), practice('b', todayDate), practice('bad', '2027-02-29')];
    expect(() => buildDailyStudyQueue({ todayDate, items })).toThrow(/非法/);
    expect(() => computeLibraryStats(items, todayDate)).toThrow(/非法/);
    expect(() => buildReviewSchedule(items, todayDate)).toThrow(/非法/);
    expect(() => isDueForReview(items[0]!, '2026-12-32')).toThrow(/非法/);
    expect(() => isDueForReview(card('a', '2026-1-02'), todayDate)).toThrow(/非法/);
    expect(isDueForReview(card('a', '2026-01-02', 'new'), todayDate)).toBe(false);
  });

  it('跨书统计、排期和每日推荐在大量已排期的卡片中保持一致', () => {
    const count = process.env.QY_REVIEW_BENCH ? 10000 : 202;
    const todayDate = '2026-12-24';
    const items = Array.from({ length: count }, (_, i) => ({
      ...practice('item-' + i, '2026-12-' + String((i * 17 % 30) + 1).padStart(2, '0')),
      bookId: 'book-' + (i % 160),
    }));
    const samples = [];
    for (let i = 0; i < (process.env.QY_REVIEW_BENCH ? 7 : 1); i++) {
      const begin = performance.now();
      const stats = computeLibraryStats(items, todayDate);
      const statsEnd = performance.now();
      const plan = buildReviewSchedule(items, todayDate);
      const planEnd = performance.now();
      const queue = buildDailyStudyQueue({ items, todayDate });
      const end = performance.now();
      expect(stats.dueReviewCount).toBe(items.filter(item => item.nextReviewAt! <= todayDate).length);
      expect(plan.due.length).toBe(stats.dueReviewCount);
      expect(plan.due.length + plan.upcoming.length).toBe(count);
      expect(queue.map(slot => slot.item.id)).toEqual(['item-0']);
      samples.push([statsEnd - begin, planEnd - statsEnd, end - planEnd, end - begin].map(t => +t.toFixed(3)));
    }
    if (process.env.QY_REVIEW_BENCH) console.log(JSON.stringify({ count, samples }));
  });
  it('prioritizes recommendations only if the latest card is actually due', () => {
    const entries = [
      card('old', '2026-12-23'), card('chosen', '2026-12-31'),
      card('future', '2027-01-01', 'review'), card('passed', '2027-01-05', 'mastered'),
      card('new', '2026-12-01', 'new'), card('undated', null, 'review'),
    ];
    const plan = buildReviewSchedule(entries, '2026-12-31', ['future', 'missing', 'chosen', 'chosen']);
    expect(plan.due.map(i => i.id)).toEqual(['chosen', 'old']);
    expect(plan.upcoming.map(i => i.id)).toEqual(['future', 'passed']);
    expect(entries[0]!.id).toBe('old');
    expect(buildReviewSchedule(entries, '2027-01-01').due.map(i => i.id)).toEqual(['old','chosen','future']);
  });

  it('reports the full count even when more than twelve items are due', () => {
    const entries = Array.from({ length: 34 }, (_, i) => card(String(i), '2026-12-01'));
    const plan = buildReviewSchedule(entries, '2026-12-30');
    expect(plan.due).toEqual(entries);
    expect(plan.upcoming).toHaveLength(0);
  });

  it('keeps the earliest upcoming reviews first and does not invent a date for an empty list', () => {
    expect(buildReviewSchedule([], '2026-12-25')).toEqual({ due: [], upcoming: [] });
    const plan = buildReviewSchedule([card('1', '2027-01-07'), card('2', '2026-12-31')], '2026-12-25');
    expect(plan.due).toHaveLength(0);
    expect(plan.upcoming.map(i => i.id)).toEqual(['2','1']);
  });
});
