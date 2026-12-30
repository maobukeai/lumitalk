import { describe, expect, it } from 'vitest';
import {
  buildFollowedComicEntries,
  formatFollowedComicProgress,
  resolveBookItemFromComicRecord,
} from '../../src/application/followedComics';
import type { ComicWatchRecord } from '../../src/infrastructure/bookSource/comicWatchHistory';
import type { BookSourceCatalog } from '../../src/domain/types';

function makeRecord(overrides: Partial<ComicWatchRecord> = {}): ComicWatchRecord {
  return {
    key: 'src-zm::book-1',
    sourceId: 'src-zm',
    bookId: 'book-1',
    title: '下垂眼小剧场',
    author: '王小立',
    coverUrl: 'https://images.zaimanhua.com/cover.jpg',
    chapterId: '',
    chapterTitle: '',
    chapterIndex: 0,
    pageIndex: 0,
    totalPages: 0,
    followed: true,
    updatedAt: 1000,
    comicReadingHint: 'webtoon',
    downloadUrl: 'https://v4api.zaimanhua.com/app/v1/comic/detail/89684',
    ...overrides,
  };
}

describe('followedComics cross-source shelf & sheet aggregation', () => {
  it('filters only followed comics across all sources, sorts by latest activity, and formats progress cleanly', () => {
    const entries = buildFollowedComicEntries({
      records: [
        makeRecord({
          key: 'src-zm::book-unfollowed',
          bookId: 'book-unfollowed',
          title: '未追漫历史',
          followed: false,
          chapterId: 'c1',
          pageIndex: 3,
          totalPages: 10,
          updatedAt: 9000,
        }),
        makeRecord({
          key: 'src-zm::book-1',
          bookId: 'book-1',
          title: '下垂眼小剧场',
          followed: true,
          updatedAt: 2000,
        }),
        makeRecord({
          key: 'src-md::book-2',
          sourceId: 'src-md',
          bookId: 'book-2',
          title: '异世界漫游记',
          author: '作者B',
          followed: true,
          chapterId: 'ch-5',
          chapterTitle: '第 5 话',
          chapterIndex: 4,
          pageIndex: 2,
          totalPages: 10,
          updatedAt: 5000,
        }),
      ],
      sources: [
        { id: 'src-zm', name: '再漫画', enabled: true },
        { id: 'src-md', name: 'MangaDex 中文', enabled: false },
      ],
    });

    expect(entries).toHaveLength(2);
    expect(entries[0]!.record.bookId).toBe('book-2');
    expect(entries[0]!.sourceName).toBe('MangaDex 中文');
    expect(entries[0]!.sourceAvailable).toBe(false);
    expect(entries[0]!.actionLabel).toBe('继续看');
    expect(entries[0]!.progressLabel).toBe('第 5 话 · 3/10页');
    expect(entries[0]!.progressPercent).toBe(30);

    expect(entries[1]!.record.bookId).toBe('book-1');
    expect(entries[1]!.sourceName).toBe('再漫画');
    expect(entries[1]!.sourceAvailable).toBe(true);
    expect(entries[1]!.actionLabel).toBe('开始看');
    expect(entries[1]!.progressLabel).toBe('刚加入追漫 · 未开始');
    expect(entries[1]!.progressPercent).toBe(0);
  });

  it('supports keyword search across title, author, source name, and chapter title', () => {
    const records = [
      makeRecord({ key: 'src-a::1', sourceId: 'src-a', bookId: '1', title: '下垂眼小剧场', author: '王小立', updatedAt: 2 }),
      makeRecord({ key: 'src-b::2', sourceId: 'src-b', bookId: '2', title: '小辣椒与萝卜头', author: 'David Revoy', updatedAt: 1 }),
    ];
    const sources = [
      { id: 'src-a', name: '再漫画', enabled: true },
      { id: 'src-b', name: 'Pepper&Carrot', enabled: true },
    ];

    expect(buildFollowedComicEntries({ records, sources, query: 'pepper' }).map((e) => e.record.bookId)).toEqual(['2']);
    expect(buildFollowedComicEntries({ records, sources, query: '萝卜头　Ｐｅｐｐｅｒ  david' })
      .map(e => e.record.bookId)).toEqual(['2']);
    expect(buildFollowedComicEntries({ records, sources, query: '王小立' }).map((e) => e.record.bookId)).toEqual(['1']);
    expect(buildFollowedComicEntries({ records, sources, query: '不存在' })).toEqual([]);
  });

  it('prefers live catalog item when cached and falls back cleanly to snapshot record for zero-download open', () => {
    const rec = makeRecord();
    const fallbackBook = resolveBookItemFromComicRecord(rec, null);
    expect(fallbackBook.id).toBe('book-1');
    expect(fallbackBook.title).toBe('下垂眼小剧场');
    expect(fallbackBook.format).toBe('comic');
    expect(fallbackBook.downloadUrl).toBe('https://v4api.zaimanhua.com/app/v1/comic/detail/89684');

    const catalog = {
      books: [{ ...fallbackBook, title: '目录内最新标题' }],
    } as unknown as BookSourceCatalog;
    expect(resolveBookItemFromComicRecord(rec, catalog).title).toBe('目录内最新标题');

    expect(formatFollowedComicProgress(makeRecord({ chapterId: 'ch-1', pageIndex: 0, totalPages: 0 }))).toEqual({
      hasProgress: true,
      progressLabel: '第 1 话 · 第1页',
      actionLabel: '继续看',
      progressPercent: 0,
    });
  });
});
