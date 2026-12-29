/** 体检 02、07、12、15。只使用内存存储和模拟目录，直接调用生产逻辑。 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  buildUnifiedStoreHistory, clearBookHistory, hideBooksFromHistory, loadBookHistoryHiddenMap,
  type BuildUnifiedStoreHistoryParams,
} from '../../src/application/storeMediaHistory';
import { searchSourcesInScope, storeSearchContext } from '../../src/application/streamingSearchEngine';
import { locateComicChapter } from '../../src/components/reader/comicChapterResume';

beforeEach(() => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
    removeItem: (key: string) => data.delete(key),
  });
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('禁止联网')));
});

afterEach(() => { vi.unstubAllGlobals(); });

const base = 1730000000000;
function history(size: number): BuildUnifiedStoreHistoryParams {
  const ids = Array.from({ length: size }, (_, i) => 'book-' + i);
  return {
    bookShelf: ids.map(id => ({
      id, title: id, chapters: Array.from({ length: 10 }), readProgressPercent: 0,
    })) as unknown as BuildUnifiedStoreHistoryParams['bookShelf'],
    readingProgressByBook: Object.fromEntries(ids.map((id, i) => [id, {
      bookId: id, cardId: id + '-1', chapterIndex: 1, chapterTitle: '',
      scrollOffset: 0, updatedAt: new Date(base + i).toISOString(),
      completedCardIds: [], bookmarkedCardIds: ['bookmark'],
    }])),
    comicWatchHistory: [], comicSources: [], videoWatchHistory: [], videoSources: [],
    activeVideoSourceId: null,
  };
}

it.each([199, 200, 201, 300])('清空 %i 本历史后不重现，书签保留，重新阅读只恢复新记录', (count) => {
  const params = history(count);
  const before = buildUnifiedStoreHistory(params);
  expect(before).toHaveLength(count);
  const entries = before.map(item => ({ bookId: item.bookTarget!.bookId, updatedAtMs: item.updatedAtMs }));
  clearBookHistory(entries, base + count);
  const bookHiddenMap = loadBookHistoryHiddenMap();
  expect(Object.keys(bookHiddenMap)).toHaveLength(1);
  expect(buildUnifiedStoreHistory({ ...params, bookHiddenMap })).toEqual([]);
  const first = params.readingProgressByBook['book-0']!;
  expect(first.bookmarkedCardIds).toEqual(['bookmark']);
  const reread = { ...first, updatedAt: new Date(base + count + 1).toISOString() };
  const after = buildUnifiedStoreHistory({
    ...params, bookHiddenMap, readingProgressByBook: { ...params.readingProgressByBook, 'book-0': reread },
  });
  expect(after.map(item => item.title)).toEqual(['book-0']);
});

it('批量隐藏 201 本历史也不能丢失最早一本', () => {
  const params = history(201);
  hideBooksFromHistory(buildUnifiedStoreHistory(params).map(item => ({
    bookId: item.bookTarget!.bookId, updatedAtMs: item.updatedAtMs,
  })));
  expect(buildUnifiedStoreHistory({ ...params, bookHiddenMap: loadBookHistoryHiddenMap() })).toEqual([]);
});

it('第一章刚打开时进度为零，稀疏章节也不推算已读比例', () => {
  const params = history(1);
  expect(buildUnifiedStoreHistory(params)[0]).toMatchObject({ progressText: '第 1 章', progressPercent: 0 });
  const later = { ...params.readingProgressByBook['book-0']!, chapterIndex: 80 };
  expect(buildUnifiedStoreHistory({ ...params, readingProgressByBook: { 'book-0': later } })[0])
    .toMatchObject({ progressText: '第 80 章', progressPercent: 0 });
});

function directory(count: number, reversed = false) {
  const chapters = Array.from({ length: count }, (_, index) => ({
    id: 'c' + (reversed ? count - index : index + 1), title: String(index), index,
  }));
  const page = (offset: number) => ({
    chapters: chapters.slice(offset, offset + 60), totalCount: chapters.length,
    isOnlineStream: true, hasMoreChapters: offset + 60 < chapters.length, nextOffset: offset + 60,
  });
  return { first: page(0), fetchPage: vi.fn(async (offset: number) => page(offset)), signal: new AbortController().signal };
}

it.each([960, 961, 1000])('历史续看第 %i 话时，按 ID 精确定位且目录连续', async target => {
  const chapterId = 'c' + target;
  const result = await locateComicChapter({ ...directory(1050), chapterId, chapterIndex: target - 1 });
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') return;
  expect(result.page.chapters[result.index]?.id).toBe(chapterId);
  expect(result.page.chapters[result.index - 1]?.id).toBe('c' + (target - 1));
});

it('目录变为倒序时按 ID 确定当前话，目标已下架时禁止回退到其他话', async () => {
  const request = { ...directory(1050, true), chapterId: 'c1000', chapterIndex: 999 };
  expect(await locateComicChapter(request)).toMatchObject({ status: 'ready', index: 50 });
  expect(request.fetchPage).not.toHaveBeenCalled();
  await expect(locateComicChapter({ ...request, chapterId: 'gone' })).rejects.toThrow('保留原进度');
});

it('目录过长时暂停定位，从上次游标继续后命中目标；旧记录没有 ID 时兼容索引', async () => {
  const request = { ...directory(1800), chapterIndex: 1699 };
  const pending = await locateComicChapter(request);
  expect(pending.status).toBe('pending');
  const result = await locateComicChapter({ ...request, first: pending.page });
  expect(result).toMatchObject({ status: 'ready', index: 1699 });
  const offsets = request.fetchPage.mock.calls.map(args => args[0]);
  expect(new Set(offsets).size).toBe(offsets.length);
});

it('重复游标或取消加载时中止定位，不产生替代章节', async () => {
  const request = { ...directory(200), chapterId: 'c200', chapterIndex: 199 };
  await expect(locateComicChapter({ ...request, fetchPage: async () => request.first })).rejects.toThrow('分页异常');
  const stop = new AbortController();
  stop.abort();
  await expect(locateComicChapter({ ...request, signal: stop.signal })).rejects.toThrow('取消');
  expect(request.fetchPage).not.toHaveBeenCalled();
});

it('只在当前源 A 搜过的词，关窗重开时不应自动交给 B', () => {
  const sources = [{ id: 'A', catalogUrl: 'a' }, { id: 'B', catalogUrl: 'b' }];
  const chosen = storeSearchContext('video', 'current', sources, 'A');
  const reopened = storeSearchContext('video', chosen.scope, sources, 'A');
  expect(reopened.key).toBe(chosen.key);
  expect(searchSourcesInScope(reopened.scope, sources, 'A').map(item => item.id)).toEqual(['A']);
  expect(storeSearchContext('video', 'all', sources, 'A').key).not.toBe(chosen.key);
  expect(storeSearchContext('video', 'current', sources, 'B').key).not.toBe(chosen.key);
  expect(storeSearchContext('video', 'current', [{ id: 'A', catalogUrl: 'changed' }], 'A').key).not.toBe(chosen.key);
  expect(storeSearchContext('drama', 'current', sources, 'A').key).not.toBe(chosen.key);
});

