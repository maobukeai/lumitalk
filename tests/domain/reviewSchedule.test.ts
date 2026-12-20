import { describe, expect, it } from 'vitest';
import { buildReviewSchedule } from '../../src/domain/knowledgeEngine';
import type { KnowledgeItem } from '../../src/domain/types';

type Entry = Pick<KnowledgeItem, 'id' | 'mastery' | 'nextReviewAt'>;
function card(id: string, nextReviewAt: string | null, mastery: Entry['mastery'] = 'learning'): Entry {
  return { id, nextReviewAt, mastery };
}

describe('Review schedule on the bookshelf', () => {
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
