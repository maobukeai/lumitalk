import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildUnifiedStoreHistory,
  classifyHistoryDayGroup,
  formatRelativeHistoryTime,
  formatVideoClock,
  groupStoreHistoryByDay,
  hideBookFromHistory,
  hideBooksFromHistory,
  loadBookHistoryHiddenMap,
  resetBookHistoryHiddenMap,
} from '../../src/application/storeMediaHistory';
import type { EnhancedBookShelfItem } from '../../src/domain/libraryEngine';
import {
  clearComicWatchHistory,
  loadComicWatchHistory,
  removeComicWatchRecord,
  saveComicWatchRecord,
  toggleComicFollow,
} from '../../src/infrastructure/bookSource/comicWatchHistory';
import {
  clearVideoWatchHistory,
  saveVideoWatchRecord,
} from '../../src/infrastructure/video/videoWatchHistory';
import type { PersistedBookReadingProgress } from '../../src/state/useAppStore';

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
}

function makeBook(overrides: Partial<EnhancedBookShelfItem> & { id: string; title: string }): EnhancedBookShelfItem {
  return {
    author: '测试作者',
    dimension: 'cognition',
    totalCards: 10,
    masteredCards: 2,
    dueCards: 0,
    coverColor: '#195E47',
    coverAccent: '#E8F4EF',
    coverUri: null,
    chapters: [
      { id: 'c1', index: 0, title: '第一章', cardIds: ['a'], masteryPercent: 0, readCardsCount: 1, readProgressPercent: 100 },
      { id: 'c2', index: 1, title: '第二章', cardIds: ['b'], masteryPercent: 0, readCardsCount: 0, readProgressPercent: 0 },
    ],
    privacyScope: 'public',
    localOnlyCount: 0,
    masteryPercent: 20,
    readCardsCount: 4,
    readProgressPercent: 40,
    readingContinueChapter: null,
    readingContinueCard: null,
    practiceChapter: null,
    practiceCard: null,
    ...overrides,
  } as EnhancedBookShelfItem;
}

describe('storeMediaHistory', () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: createMemoryStorage(),
    });
    resetBookHistoryHiddenMap();
    clearComicWatchHistory();
    clearVideoWatchHistory();
  });

  afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  it('formats video clock, relative times, and day groups accurately', () => {
    expect(formatVideoClock(0)).toBe('0:00');
    expect(formatVideoClock(85)).toBe('1:25');
    expect(formatVideoClock(3725)).toBe('1:02:05');

    const now = new Date(2026, 11, 21, 18, 30, 0).getTime();
    const justNow = now - 20_000;
    const minsAgo = now - 15 * 60_000;
    const hoursAgo = now - 3 * 3_600_000;
    const yesterday = new Date(2026, 11, 20, 22, 0, 0).getTime();
    const earlier = new Date(2026, 11, 12, 10, 0, 0).getTime();

    expect(formatRelativeHistoryTime(justNow, now)).toBe('刚刚');
    expect(formatRelativeHistoryTime(minsAgo, now)).toBe('15 分钟前');
    expect(formatRelativeHistoryTime(hoursAgo, now)).toBe('3 小时前');
    expect(formatRelativeHistoryTime(yesterday, now)).toBe('昨天');
    expect(formatRelativeHistoryTime(earlier, now)).toBe('12月12日');

    expect(classifyHistoryDayGroup(hoursAgo, now)).toBe('today');
    expect(classifyHistoryDayGroup(yesterday, now)).toBe('yesterday');
    expect(classifyHistoryDayGroup(earlier, now)).toBe('earlier');
  });

  it('merges books, comics, and videos sorted newest-first and skips follow-only comics', () => {
    const baseMs = Date.parse('2026-12-21T10:05:00.000Z');
    const book = makeBook({ id: 'b1', title: '非暴力沟通', readProgressPercent: 42 });
    const progressMap: Record<string, PersistedBookReadingProgress> = {
      b1: {
        bookId: 'b1',
        cardId: 'card-3',
        chapterIndex: 2,
        chapterTitle: '观察而非评论',
        scrollOffset: 120,
        completedCardIds: ['card-1', 'card-2'],
        bookmarkedCardIds: [],
        updatedAt: new Date(baseMs - 120_000).toISOString(),
      },
    };

    toggleComicFollow({
      sourceId: 'comic-src',
      bookId: 'follow-only',
      title: '仅收藏未阅读',
      author: '作者',
    });
    const readComic = saveComicWatchRecord({
      sourceId: 'comic-src',
      bookId: 'c1',
      title: '葬送的芙莉莲',
      author: '山田钟人',
      coverUrl: null,
      chapterId: 'ch-18',
      chapterTitle: '第 18 话',
      chapterIndex: 17,
      pageIndex: 8,
      totalPages: 24,
    });

    const video = saveVideoWatchRecord({
      sourceId: 'video-src',
      videoId: 'v1',
      title: '庆余年',
      posterUrl: null,
      lineId: 'l1',
      episodeId: 'ep6',
      episodeTitle: '第 6 集',
      episodeIndex: 5,
      positionSec: 860,
      durationSec: 2700,
      rating: 'general',
    });

    const comics = loadComicWatchHistory().map((rec) =>
      rec.key === readComic.key ? { ...rec, updatedAt: baseMs - 60_000 } : rec
    );
    const items = buildUnifiedStoreHistory({
      bookShelf: [book],
      readingProgressByBook: progressMap,
      comicWatchHistory: comics,
      comicSources: [{ id: 'comic-src', name: '主漫源' }],
      videoWatchHistory: [{ ...video, updatedAt: baseMs }],
      videoSources: [{ id: 'video-src', name: '主片源', adult: false }],
      activeVideoSourceId: 'video-src',
    });

    expect(items).toHaveLength(3);
    expect(items.some((i) => i.title === '仅收藏未阅读')).toBe(false);
    expect(items.map((i) => i.kind)).toEqual(['video', 'comic', 'book']);
    expect(items[0]!.progressText).toBe('第 6 集 · 14:20 / 45:00');
    expect(items[0]!.progressPercent).toBe(32);

    const comicItem = items.find((i) => i.id === `comic::${readComic.key}`);
    expect(comicItem?.progressText).toBe('第 18 话 · 第 9/24 页');
    expect(comicItem?.progressPercent).toBe(38);
    expect(comicItem?.sourceName).toBe('主漫源');

    const bookItem = items.find((i) => i.id === 'book::b1');
    expect(bookItem?.progressText).toBe('观察而非评论 · 42%');
    expect(bookItem?.progressPercent).toBe(42);

    const grouped = groupStoreHistoryByDay(items, baseMs + 30_000);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.key).toBe('today');
  });

  it('hides books non-destructively and restores them when newer progress arrives', () => {
    const book = makeBook({ id: 'b2', title: '被讨厌的勇气', readProgressPercent: 28 });
    const oldIso = '2026-12-20T10:00:00.000Z';
    const oldMs = Date.parse(oldIso);

    const hidden = hideBookFromHistory('b2', oldMs);
    expect(loadBookHistoryHiddenMap().b2).toBe(oldMs);

    const hiddenResult = buildUnifiedStoreHistory({
      bookShelf: [book],
      readingProgressByBook: {
        b2: {
          bookId: 'b2',
          cardId: 'k2',
          chapterIndex: 1,
          chapterTitle: '第二夜',
          scrollOffset: 0,
          completedCardIds: ['k1'],
          bookmarkedCardIds: ['k1'],
          updatedAt: oldIso,
        },
      },
      bookHiddenMap: hidden,
      comicWatchHistory: [],
      comicSources: [],
      videoWatchHistory: [],
      videoSources: [],
      activeVideoSourceId: null,
    });
    expect(hiddenResult).toHaveLength(0);

    const restoredResult = buildUnifiedStoreHistory({
      bookShelf: [book],
      readingProgressByBook: {
        b2: {
          bookId: 'b2',
          cardId: 'k3',
          chapterIndex: 1,
          chapterTitle: '第二夜',
          scrollOffset: 20,
          completedCardIds: ['k1', 'k2'],
          bookmarkedCardIds: ['k1'],
          updatedAt: '2026-12-21T08:00:00.000Z',
        },
      },
      bookHiddenMap: hidden,
      comicWatchHistory: [],
      comicSources: [],
      videoWatchHistory: [],
      videoSources: [],
      activeVideoSourceId: null,
    });
    expect(restoredResult).toHaveLength(1);

    const multiHidden = hideBooksFromHistory([
      { bookId: 'b2', updatedAtMs: Date.parse('2026-12-21T08:00:00.000Z') },
    ]);
    expect(multiHidden.b2).toBe(Date.parse('2026-12-21T08:00:00.000Z'));
  });

  it('isolates adult video records unless that adult source is active', () => {
    const adultRec = saveVideoWatchRecord({
      sourceId: 'adult-src',
      videoId: 'av1',
      title: '私密测试片',
      posterUrl: null,
      lineId: 'l1',
      episodeId: 'e1',
      episodeTitle: '第 1 集',
      episodeIndex: 0,
      positionSec: 120,
      durationSec: 600,
      rating: 'adult',
    });

    const hiddenInNormal = buildUnifiedStoreHistory({
      bookShelf: [],
      readingProgressByBook: {},
      comicWatchHistory: [],
      comicSources: [],
      videoWatchHistory: [adultRec],
      videoSources: [
        { id: 'normal-src', name: '普通片源', adult: false },
        { id: 'adult-src', name: '私密片源', adult: true },
      ],
      activeVideoSourceId: 'normal-src',
    });
    expect(hiddenInNormal).toHaveLength(0);

    const visibleInAdult = buildUnifiedStoreHistory({
      bookShelf: [],
      readingProgressByBook: {},
      comicWatchHistory: [],
      comicSources: [],
      videoWatchHistory: [adultRec],
      videoSources: [
        { id: 'normal-src', name: '普通片源', adult: false },
        { id: 'adult-src', name: '私密片源', adult: true },
      ],
      activeVideoSourceId: 'adult-src',
    });
    expect(visibleInAdult).toHaveLength(1);
    expect(visibleInAdult[0]!.sourceName).toBe('私密片源');
  });

  it('supports comic watch history save, remove, and clear roundtrip', () => {
    saveComicWatchRecord({
      sourceId: 's1',
      bookId: 'm1',
      title: '迷宫饭',
      author: '九井谅子',
      coverUrl: null,
      chapterId: 'ch1',
      chapterTitle: '第 1 话',
      chapterIndex: 0,
      pageIndex: 4,
      totalPages: 20,
    });
    saveComicWatchRecord({
      sourceId: 's1',
      bookId: 'm2',
      title: '蓝箱',
      author: '三浦糀',
      coverUrl: null,
      chapterId: 'ch2',
      chapterTitle: '第 2 话',
      chapterIndex: 1,
      pageIndex: 6,
      totalPages: 18,
    });
    expect(loadComicWatchHistory()).toHaveLength(2);
    removeComicWatchRecord('s1', 'm1');
    expect(loadComicWatchHistory().map((r) => r.bookId)).toEqual(['m2']);
    clearComicWatchHistory();
    expect(loadComicWatchHistory()).toHaveLength(0);
  });
});
