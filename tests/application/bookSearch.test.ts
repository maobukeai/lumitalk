import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bookSearchSections, createBookSearch, nextBookHit, type BookSearchHitRef, type BookSearchPage, type BookSearchSection,
} from '../../src/application/bookSearch';

function book(count: number, paragraphs = 1): BookSearchSection[] {
  return Array.from({ length: count }, (_, i) => ({
    card: {
      id: 's-' + i, title: '课文 ' + i, summary: '', coreMechanism: '', commonPitfall: '',
      exampleDialogue: '', mantra: '',
      rawSourceText: Array.from({ length: paragraphs }, (_, n) => '🙂邮局 Ｑ+' + n).join('\n\n'),
    },
    chapter: { chapterId: 'ch-' + i, chapterTitle: '小路', chapterIndex: i + 1 }, globalIndex: i,
  }));
}

describe('local book search', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('stops at the first preview page and resumes without rereading sections or retaining all excerpts', () => {
    const sections = book(32);
    const first = sections[0]!.card;
    const text = first.rawSourceText;
    const read = vi.fn(() => text);
    Object.defineProperty(first, 'rawSourceText', { get: read });
    const later = vi.fn(() => text);
    Object.defineProperty(sections[30]!.card, 'rawSourceText', { get: later });
    const search = createBookSearch(sections, '书', ' q+ ');
    let page: BookSearchPage;
    search.page(20, result => { page = result; });
    vi.runAllTimers();
    expect(page!.more).toBe(true);
    expect(page!.hits).toHaveLength(20);
    expect(page!.hits[0]).toMatchObject({ offset: 5, index: 0, section: 1, matched: 'Ｑ+', before: '🙂邮局 ' });
    expect(later).not.toHaveBeenCalled();
    const selection = search.select(page!, 19, 'book');
    expect(selection.hits).toHaveLength(20);
    let hits: readonly BookSearchHitRef[];
    selection.complete!(items => { hits = items; });
    vi.runAllTimers();
    expect(hits!).toHaveLength(32);
    expect(hits![20]).toEqual({ cardId: 's-20', index: 0, offset: 5 });
    expect(hits![31]).toEqual({ cardId: 's-31', index: 0, offset: 5 });
    expect(read).toHaveBeenCalledTimes(1);
    expect(later).toHaveBeenCalledTimes(1);
  });

  it('keeps the lookahead hit exactly once across several pages within one long chapter', () => {
    const search = createBookSearch(book(1, 61), '书', '邮局');
    for (const limit of [20, 40, 60, 80]) {
      const received = vi.fn();
      search.page(limit, received);
      vi.runAllTimers();
      const result: BookSearchPage = received.mock.calls[0]![0];
      expect(result.hits.map(h => h.index)).toEqual(Array.from({ length: Math.min(61, limit) }, (_, i) => i));
      expect(result.more).toBe(limit < 61);
      if (!result.more) expect(search.select(result, 0, 'section').complete).toBeUndefined();
    }
  });

  it('cancels an old page request and can continue a partially scanned long section after an early click', () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock += 2);
    const search = createBookSearch(book(1, 240), '书', '邮局');
    let page: BookSearchPage;
    search.page(20, result => { page = result; });
    vi.runAllTimers();
    const stale = vi.fn();
    search.page(40, stale);
    vi.advanceTimersByTime(5);
    const selection = search.select(page!, 5, 'section');
    const cancelled = vi.fn();
    const cancel = selection.complete!(cancelled);
    vi.advanceTimersByTime(8);
    cancel();
    vi.runAllTimers();
    expect(stale).not.toHaveBeenCalled();
    expect(cancelled).not.toHaveBeenCalled();
    const receive = vi.fn();
    selection.complete!(receive);
    vi.runAllTimers();
    const refs: BookSearchHitRef[] = receive.mock.calls[0]![0];
    expect(refs.map(h => h.index)).toEqual(Array.from({ length: 240 }, (_, i) => i));
  });

  it('keeps no-hit searches interruptible and scopes them to only the supplied sections', () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock += 3);
    const cancelReceiver = vi.fn();
    const stop = createBookSearch(book(5, 300), '书', '不存在').page(20, cancelReceiver);
    vi.advanceTimersByTime(10);
    stop();
    vi.runAllTimers();
    expect(cancelReceiver).not.toHaveBeenCalled();
    const blank = vi.fn();
    createBookSearch([], '书', '邮局').page(20, blank);
    vi.runAllTimers();
    expect(blank).toHaveBeenCalledWith({ query: '邮局', hits: [], more: false });
  });

  it('searches every section of the selected chapter even if a different chapter has the same name', () => {
    const list = book(4);
    list[2]!.chapter = { ...list[1]!.chapter };
    expect(bookSearchSections(list, 'section', 's-2').map(s => s.card.id)).toEqual(['s-1', 's-2']);
    expect(bookSearchSections(list, 'section', 'missing')).toEqual([]);
    expect(bookSearchSections(list, 'section', null)).toEqual([]);
    expect(bookSearchSections(list, 'book', 's-2')).toBe(list);
  });

  it('wraps only after the full result count is known', () => {
    expect(nextBookHit(19, 20, 1, true)).toBeNull();
    expect(nextBookHit(0, 20, -1, true)).toBeNull();
    expect(nextBookHit(0, 20, 1, true)).toBe(1);
    expect(nextBookHit(0, 23, -1, false)).toBe(22);
    expect(nextBookHit(22, 23, 1, false)).toBe(0);
    expect(nextBookHit(0, 1, 1, false)).toBeNull();
  });
});
