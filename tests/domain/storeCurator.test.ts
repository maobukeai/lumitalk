import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_STORE_FILTER_STATE,
  buildStoreRankings,
  buildStoreShelves,
  extractComicBadgeMeta,
  filterAndSortStoreBooks,
  mergeCrossSourceSearchResults,
  pickStoreHeroItems,
  resolveStoreChannelForSource,
} from '../../src/domain/storeCurator';
import {
  COMIC_PREVIEW_CACHE_MAX,
  clearComicPreviewCache,
  fetchComicChapterPreviewList,
  resolveOnlineComicChapterPages,
  validatePublicHttpsPreviewUrl,
} from '../../src/infrastructure/bookSource/comicPreviewClient';
import {
  clearComicWatchHistory,
  getComicWatchRecord,
  isComicFollowed,
  loadComicWatchHistory,
  saveComicWatchRecord,
  toggleComicFollow,
} from '../../src/infrastructure/bookSource/comicWatchHistory';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCategory,
} from '../../src/domain/types';

function makeBook(overrides: Partial<BookSourceBookItem> = {}): BookSourceBookItem {
  return {
    id: overrides.id ?? 'b-1',
    code: overrides.code ?? '001',
    title: overrides.title ?? '示例图书',
    author: overrides.author ?? '示例作者',
    year: overrides.year ?? 2023,
    categoryId: overrides.categoryId ?? 'cat-general',
    dimension: overrides.dimension ?? 'cognition',
    format: overrides.format ?? 'epub',
    path: overrides.path ?? 'books/001.epub',
    sizeBytes: overrides.sizeBytes ?? 1_000_000,
    ...overrides,
  };
}

function makeComic(overrides: Partial<BookSourceBookItem> = {}): BookSourceBookItem {
  return makeBook({
    id: overrides.id ?? 'md-11111111-2222-3333-4444-555555555555',
    code: overrides.code ?? 'MD001',
    title: overrides.title ?? '示例漫画',
    author: overrides.author ?? '漫画家',
    categoryId: overrides.categoryId ?? 'comic-manga-ja',
    dimension: overrides.dimension ?? 'charm',
    format: overrides.format ?? 'comic',
    path: overrides.path ?? 'mangadex/11111111.comic.json',
    sizeBytes: overrides.sizeBytes ?? 0,
    coverUrl:
      overrides.coverUrl !== undefined
        ? overrides.coverUrl
        : 'https://uploads.mangadex.org/covers/1111/cover.512.jpg',
    downloadUrl:
      overrides.downloadUrl !== undefined
        ? overrides.downloadUrl
        : 'https://api.mangadex.org/manga/11111111-2222-3333-4444-555555555555/feed?translatedLanguage[]=zh&order[chapter]=asc&limit=96&lumitalk_hint=manga_rtl',
    comicReadingHint:
      overrides.comicReadingHint !== undefined
        ? overrides.comicReadingHint
        : 'manga_rtl',
    ...overrides,
  });
}

afterEach(() => {
  clearComicPreviewCache();
  clearComicWatchHistory();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('storeCurator', () => {
  describe('resolveStoreChannelForSource', () => {
    it('returns comic when source mediaKind is comic', () => {
      expect(resolveStoreChannelForSource({ mediaKind: 'comic' }, null)).toBe('comic');
    });

    it('returns comic when catalog protocol is comic protocol', () => {
      expect(
        resolveStoreChannelForSource(
          { mediaKind: 'book' },
          { protocol: 'mangadex_v5', books: [] }
        )
      ).toBe('comic');
      expect(
        resolveStoreChannelForSource(
          undefined,
          { protocol: 'peppercarrot_json', books: [] }
        )
      ).toBe('comic');
      expect(
        resolveStoreChannelForSource(
          null,
          { protocol: 'comic_rss', books: [] }
        )
      ).toBe('comic');
    });

    it('returns comic when majority of catalog books are comic/cbz', () => {
      const books = [
        makeBook({ id: '1', format: 'cbz' }),
        makeBook({ id: '2', format: 'comic' }),
        makeBook({ id: '3', format: 'epub' }),
      ];
      expect(
        resolveStoreChannelForSource(
          { mediaKind: 'book' },
          { protocol: 'opds_1_2', books }
        )
      ).toBe('comic');
    });

    it('returns book when source is book or tie/minority comics', () => {
      const books = [
        makeBook({ id: '1', format: 'cbz' }),
        makeBook({ id: '2', format: 'epub' }),
      ];
      expect(
        resolveStoreChannelForSource(
          { mediaKind: 'book' },
          { protocol: 'opds_1_2', books }
        )
      ).toBe('book');
      expect(resolveStoreChannelForSource(null, null)).toBe('book');
    });
  });

  describe('extractComicBadgeMeta', () => {
    it('labels a Mainland comic by its source and preserves its reading direction', () => {
      const comic = makeComic({ title: '恩返篇', comicLanguageTag: 'zh-cn', comicReadingHint: 'comic_ltr' });
      expect(extractComicBadgeMeta(comic, { protocol: 'bh3_html', sourceName: '崩坏3 官方漫画' })).toMatchObject({
        modeLabel: '国漫',
        languageLabel: '简中',
        statusLabel: '可选话',
        readingHint: 'comic_ltr',
      });
    });

    it('extracts mode, language, and status for MangaDex zh manga', () => {
      const comic = makeComic({
        title: '葬送的芙莉莲',
        chapterCount: 39,
        comicReadingHint: 'manga_rtl',
      });
      const meta = extractComicBadgeMeta(comic, {
        protocol: 'mangadex_v5',
        sourceName: 'MangaDex',
      });
      expect(meta).toEqual({
        isComic: true,
        modeLabel: '日漫 RTL',
        languageLabel: '简中',
        statusLabel: '全 39 话',
        readingHint: 'manga_rtl',
      });
    });

    it('extracts webtoon / 繁中 / 在线连载 metadata', () => {
      const comic = makeComic({
        title: '轉生漫遊 (ZH-HK)',
        categoryId: 'comic-manhwa-ko',
        comicReadingHint: 'webtoon',
        downloadUrl:
          'https://api.mangadex.org/manga/2222/feed?translatedLanguage[]=zh-hk&lumitalk_hint=webtoon',
      });
      const meta = extractComicBadgeMeta(comic);
      expect(meta.modeLabel).toBe('条漫');
      expect(meta.languageLabel).toBe('繁中');
      expect(meta.statusLabel).toBe('在线连载');
      expect(meta.readingHint).toBe('webtoon');
    });

    it('handles CBZ single volume, comic_ltr, EN and Japanese labels', () => {
      const cbz = makeBook({
        format: 'cbz',
        title: 'Science Strip (EN)',
        comicReadingHint: 'comic_ltr',
      });
      expect(extractComicBadgeMeta(cbz)).toEqual({
        isComic: true,
        modeLabel: '欧美 LTR',
        languageLabel: 'EN',
        statusLabel: 'CBZ 单卷',
        readingHint: 'comic_ltr',
      });

      const ja = makeBook({
        format: 'comic',
        title: '漫画作品 (JA)',
        chapterCount: 1,
      });
      expect(extractComicBadgeMeta(ja)).toEqual({
        isComic: true,
        modeLabel: '漫画',
        languageLabel: '日文',
        statusLabel: '在线连载',
        readingHint: null,
      });

      const rss = makeBook({
        format: 'comic',
        downloadUrl: 'https://xkcd.com/atom.xml?lumitalk_rss_idx=0',
        title: 'XKCD #3000',
        chapterCount: 1,
      });
      expect(
        extractComicBadgeMeta(rss, { protocol: 'comic_rss', sourceName: 'XKCD' })
      ).toMatchObject({
        isComic: true,
        languageLabel: 'EN',
        statusLabel: '单篇短漫',
      });
    });

    it.each([
      ["https://rivercomic.blogspot.com/feeds/posts/default/-/River%27s%20543", '繁中'],
      ['https://blog.mixflavor.com/feed', '繁中'],
      [`https://321comic.com/category/${encodeURI('格式分類/四格漫畫')}/feed/`, '繁中'],
      ['https://xkcd.tw/feed', '繁中'],
      ['https://xkcd.com/atom.xml', 'EN'],
      ['https://www.peppercarrot.com/0_sources/episodes.json', '简中'],
    ])('uses verified language for an older cached catalog item from %s', (downloadUrl, label) => {
      expect(extractComicBadgeMeta(makeComic({ title: '單篇 A', downloadUrl: `${downloadUrl}?lumitalk_rss_idx=0` }))
        .languageLabel).toBe(label);
    });

    it('does not guess the writing system of an unlabeled RSS comic from its title', () => {
      const comic = makeComic({ title: '山川景色', downloadUrl: 'https://example.com/feed?lumitalk_rss_idx=0' });
      expect(extractComicBadgeMeta(comic, { protocol: 'comic_rss', sourceName: 'Example' }).languageLabel).toBeNull();
      expect(extractComicBadgeMeta({ ...comic, comicLanguageTag: 'zh' }).languageLabel).toBe('中文');
      expect(extractComicBadgeMeta({ ...comic, comicLanguageTag: 'zh-hant-cn' }).languageLabel).toBe('繁中');
      expect(extractComicBadgeMeta({ ...comic, comicLanguageTag: 'zh-hans-hk' }).languageLabel).toBe('简中');
    });
  });

  describe('pickStoreHeroItems', () => {
    it('prioritizes covers, rich descriptions, and diverse categories/authors up to 5', () => {
      const books: BookSourceBookItem[] = [
        makeBook({ id: 'no-cover', author: 'A', categoryId: 'c1', description: '很长'.repeat(40) }),
        makeBook({
          id: 'h1',
          author: 'A1',
          categoryId: 'c1',
          coverUrl: 'https://example.com/1.jpg',
          description: '深入解析沟通底层逻辑与心理学实战模型的一本佳作。',
        }),
        makeBook({
          id: 'h2',
          author: 'A1',
          categoryId: 'c1',
          coverUrl: 'https://example.com/2.jpg',
          description: '同作者同分类，应让位于更丰富的分类。',
        }),
        makeBook({
          id: 'h3',
          author: 'A2',
          categoryId: 'c2',
          coverPath: '003.jpg',
          description: '高人气奇幻轻小说，世界观完整。',
        }),
        makeBook({
          id: 'h4',
          author: 'A3',
          categoryId: 'c3',
          coverUrl: 'https://example.com/4.jpg',
          description: '实用认知心理学导读。',
        }),
        makeBook({
          id: 'h5',
          author: 'A4',
          categoryId: 'c4',
          coverUrl: 'https://example.com/5.jpg',
          description: '治愈系散文合集。',
        }),
        makeBook({
          id: 'h6',
          author: 'A5',
          categoryId: 'c5',
          coverUrl: 'https://example.com/6.jpg',
          description: '自然科学通识读本。',
        }),
      ];

      const heroes = pickStoreHeroItems(books, { count: 5, isComic: false });
      expect(heroes).toHaveLength(5);
      expect(heroes.map((b) => b.id)).not.toContain('no-cover');
      expect(heroes.map((b) => b.id)).not.toContain('h2');
      expect(new Set(heroes.map((b) => b.categoryId)).size).toBe(5);
    });

    it('caps count at 5 and handles empty list', () => {
      expect(pickStoreHeroItems([], { isComic: true })).toEqual([]);
      const comics = Array.from({ length: 8 }, (_, i) =>
        makeComic({ id: `c-${i}`, categoryId: `cat-${i}` })
      );
      expect(pickStoreHeroItems(comics, { count: 9, isComic: true })).toHaveLength(5);
    });
  });

  describe('buildStoreShelves', () => {
    it('builds 2-4 themed book shelves excluding hero ids when enough books exist', () => {
      const categories: BookSourceCategory[] = [
        { id: 'novel', label: '轻小说', dimension: 'charm' },
        { id: 'acad', label: '学术研究', dimension: 'cognition' },
      ];
      const books = [
        makeBook({
          id: 'hero-1',
          categoryId: 'novel',
          coverUrl: 'https://example.com/h.jpg',
          description: '这是一段很长的精选简介用于测试排除逻辑。',
        }),
        makeBook({
          id: 'b1',
          categoryId: 'novel',
          title: '轻小说 A',
          dimension: 'charm',
          coverUrl: 'https://example.com/1.jpg',
          description: '热门动画化奇幻轻小说，人物立体情节紧凑。',
        }),
        makeBook({
          id: 'b2',
          categoryId: 'novel',
          title: '轻小说 B',
          dimension: 'sunshine',
          coverUrl: 'https://example.com/2.jpg',
          description: '温馨轻松的校园治愈小说。',
        }),
        makeBook({
          id: 'b3',
          categoryId: 'acad',
          title: '认知科学导论',
          dimension: 'cognition',
          coverUrl: 'https://example.com/3.jpg',
          description: '系统梳理认知心理学与决策模型前沿进展。',
          year: 2024,
        }),
        makeBook({
          id: 'b4',
          categoryId: 'acad',
          title: '表达力修炼',
          dimension: 'expression',
          coverUrl: 'https://example.com/4.jpg',
          description: '实用沟通与结构化表达研究笔记。',
          year: 2025,
        }),
        makeBook({ id: 'b5', categoryId: 'novel', title: '新书 C', year: 2025 }),
        makeBook({ id: 'b6', categoryId: 'acad', title: '新书 D', year: 2024 }),
      ];

      const shelves = buildStoreShelves(books, categories, {
        isComic: false,
        excludeIds: new Set(['hero-1']),
      });
      expect(shelves.length).toBeGreaterThanOrEqual(2);
      expect(shelves.length).toBeLessThanOrEqual(4);
      const allIds = shelves.flatMap((s) => s.books.map((b) => b.id));
      expect(allIds).not.toContain('hero-1');
    });

    it('builds themed comic shelves (条漫竖滑专场 / 日漫经典 / 全彩与极客四格 / 人气连载)', () => {
      const categories: BookSourceCategory[] = [
        { id: 'comic-manhwa-ko', label: '韩国条漫', dimension: 'sunshine' },
        { id: 'comic-manga-ja', label: '日本漫画', dimension: 'charm' },
        { id: 'pc-series', label: '全彩典藏', dimension: 'sunshine' },
      ];
      const comics = [
        makeComic({ id: 'w1', categoryId: 'comic-manhwa-ko', comicReadingHint: 'webtoon' }),
        makeComic({ id: 'w2', categoryId: 'comic-manhwa-ko', comicReadingHint: 'webtoon' }),
        makeComic({ id: 'j1', categoryId: 'comic-manga-ja', comicReadingHint: 'manga_rtl' }),
        makeComic({ id: 'j2', categoryId: 'comic-manga-ja', comicReadingHint: 'manga_rtl' }),
        makeComic({
          id: 'p1',
          categoryId: 'pc-series',
          comicReadingHint: 'comic_ltr',
          title: '全彩开源漫画 1',
          chapterCount: 39,
        }),
        makeComic({
          id: 'p2',
          categoryId: 'pc-series',
          comicReadingHint: 'comic_ltr',
          title: '极客四格短漫 2',
          chapterCount: 12,
        }),
        makeComic({ id: 's1', chapterCount: 50, title: '长篇连载 A' }),
        makeComic({ id: 's2', chapterCount: 80, title: '长篇连载 B' }),
      ];

      const catalog: BookSourceCatalog = {
        schemaVersion: 1,
        protocol: 'mangadex_v5',
        sourceName: 'MangaDex',
        updatedAt: new Date().toISOString(),
        basePath: './',
        categories,
        books: comics,
      };
      const shelves = buildStoreShelves(comics, categories, {
        isComic: true,
        catalog,
      });
      expect(shelves.length).toBeGreaterThanOrEqual(2);
      expect(shelves.length).toBeLessThanOrEqual(4);
      const titles = shelves.map((s) => s.title);
      expect(titles).toContain('条漫竖滑专场');
      expect(titles).toContain('日漫经典');
    });
  });

  describe('buildStoreRankings', () => {
    it('returns up to TOP 9 ranked entries with sequential ranks and metadata', () => {
      const books = Array.from({ length: 12 }, (_, i) =>
        makeBook({
          id: `r-${i}`,
          title: `排名书 ${i}`,
          author: i % 2 === 0 ? `作者 ${i}` : '',
          format: 'epub',
          coverUrl: i < 10 ? `https://example.com/${i}.jpg` : undefined,
          chapterCount: i === 5 ? 40 : 1,
          description: i === 5 ? '超详细简介'.repeat(10) : '简介',
        })
      );
      const rankings = buildStoreRankings(
        books,
        [{ id: 'cat-general', label: '通识', dimension: 'cognition' }],
        { isComic: false }
      );
      expect(rankings).toHaveLength(9);
      expect(rankings.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      expect(rankings[0]!.book.id).toBe('r-5');
      expect(rankings[0]!.badgeText).toBe('40章');
      expect(rankings.every((r) => r.subtitle.length > 0)).toBe(true);
    });

    it('formats comic ranking badge text concisely', () => {
      const comics = [
        makeComic({ id: 'c1', chapterCount: 39, comicReadingHint: 'webtoon' }),
        makeComic({ id: 'c2', comicReadingHint: 'manga_rtl' }),
      ];
      const rankings = buildStoreRankings(comics, [], { isComic: true });
      expect(rankings[0]!.badgeText).toBe('全39话');
      expect(rankings[1]!.badgeText).toBe('日漫 RTL·简中');
    });
  });

  describe('filterAndSortStoreBooks', () => {
    const sample = [
      makeBook({
        id: 'a',
        title: '乙书',
        format: 'epub',
        sizeBytes: 200,
        chapterCount: 5,
        year: 2021,
        coverUrl: 'https://example.com/a.jpg',
        comicReadingHint: 'webtoon',
      }),
      makeBook({
        id: 'b',
        title: '甲书',
        format: 'pdf',
        sizeBytes: 500,
        chapterCount: 20,
        year: 2024,
        comicReadingHint: 'manga_rtl',
      }),
      makeBook({
        id: 'c',
        title: '丙书',
        format: 'epub',
        sizeBytes: 100,
        chapterCount: 1,
        year: null,
        coverPath: 'c.jpg',
      }),
    ];
    const imported = new Set(['a']);

    it('filters by shelf status, format, comicHint, and hasCoverOnly without mutating', () => {
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, status: 'shelved' }, imported)
          .map((x) => x.id)
      ).toEqual(['a']);
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, status: 'unshelved' }, imported)
          .map((x) => x.id)
      ).toEqual(['b', 'c']);
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, format: 'pdf' }, imported)
          .map((x) => x.id)
      ).toEqual(['b']);
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, comicHint: 'webtoon' }, imported)
          .map((x) => x.id)
      ).toEqual(['a']);
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, hasCoverOnly: true }, imported)
          .map((x) => x.id)
      ).toEqual(['a', 'c']);
      expect(sample.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    });

    it('sorts by title, size, chapters, and year (nulls last)', () => {
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, sortBy: 'size' }, imported)
          .map((x) => x.id)
      ).toEqual(['b', 'a', 'c']);
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, sortBy: 'chapters' }, imported)
          .map((x) => x.id)
      ).toEqual(['b', 'a', 'c']);
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, sortBy: 'year' }, imported)
          .map((x) => x.id)
      ).toEqual(['b', 'a', 'c']);
      expect(
        filterAndSortStoreBooks(sample, { ...DEFAULT_STORE_FILTER_STATE, sortBy: 'title' }, imported)
          .map((x) => x.title)
      ).toEqual(['丙书', '甲书', '乙书']);
    });
  });

  describe('mergeCrossSourceSearchResults', () => {
    it('merges same-source local+remote groups, dedupes preferring richer metadata, and keeps distinct sources separate', () => {
      const merged = mergeCrossSourceSearchResults([
        {
          sourceId: 's1',
          sourceName: '轻小说文库',
          mediaKind: 'book',
          items: [
            makeBook({ id: 'b1', title: '狼与辛香料', author: '支仓冻砂', path: '1.epub' }),
          ],
        },
        {
          sourceId: 's1',
          sourceName: '轻小说文库',
          mediaKind: 'book',
          items: [
            makeBook({
              id: 'b1-remote',
              title: '狼与辛香料',
              author: '支仓冻砂',
              path: '1-full.epub',
              coverUrl: 'https://example.com/spice.jpg',
              description: '远程补全的完整简介',
            }),
            makeBook({ id: 'b2', title: '奇诺之旅', author: '时雨泽惠一', path: '2.epub' }),
          ],
        },
        {
          sourceId: 's2',
          sourceName: '繁中书库',
          mediaKind: 'book',
          items: [
            makeBook({ id: 'b1', title: '狼与辛香料', author: '支仓冻砂', path: '1.epub' }),
          ],
        },
        {
          sourceId: 'empty',
          sourceName: '空源',
          mediaKind: 'book',
          items: [],
        },
      ]);

      expect(merged).toHaveLength(2);
      expect(merged[0]!.sourceId).toBe('s1');
      expect(merged[0]!.items).toHaveLength(2);
      expect(merged[0]!.items[0]!.coverUrl).toBe('https://example.com/spice.jpg');
      expect(merged[1]!.sourceId).toBe('s2');
      expect(merged[1]!.items).toHaveLength(1);
    });
  });
});

describe('comicPreviewClient', () => {
  describe('validatePublicHttpsPreviewUrl', () => {
    it('allows clean public https URLs and rejects unsafe URLs', () => {
      expect(validatePublicHttpsPreviewUrl('https://api.mangadex.org/manga/123/feed')).not.toBeNull();
      expect(validatePublicHttpsPreviewUrl('http://api.mangadex.org/manga/123/feed')).toBeNull();
      expect(validatePublicHttpsPreviewUrl('https://user:pass@api.mangadex.org/manga/123/feed')).toBeNull();
      expect(validatePublicHttpsPreviewUrl('https://api.mangadex.org/manga/../feed')).toBeNull();
      expect(validatePublicHttpsPreviewUrl('https://api.mangadex.org/manga/%2e%2e/feed')).toBeNull();
      expect(validatePublicHttpsPreviewUrl('https://localhost/feed')).toBeNull();
      expect(validatePublicHttpsPreviewUrl('https://127.0.0.1/feed')).toBeNull();
      expect(validatePublicHttpsPreviewUrl('https://192.168.1.10/feed')).toBeNull();
      expect(validatePublicHttpsPreviewUrl('https://10.0.0.5/feed')).toBeNull();
      expect(validatePublicHttpsPreviewUrl('https://example.com/feed?token=secret')).toBeNull();
    });
  });

  it('fetches, dedupes, sorts MangaDex chapters and hits LRU cache on repeat call', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(url).toContain('/manga/11111111-2222-3333-4444-555555555555/feed');
      expect(url).toContain('limit=60');
      expect(url).toContain('order%5Bchapter%5D=asc');
      expect(url).toContain('contentRating%5B%5D=safe');
      expect(url).toContain('contentRating%5B%5D=suggestive');
      return new Response(
        JSON.stringify({
          total: 3,
          data: [
            {
              id: 'ch-2-en',
              attributes: { chapter: '2', title: 'Second', translatedLanguage: 'en', pages: 20 },
            },
            {
              id: 'ch-2-zh',
              attributes: { chapter: '2', volume: '1', title: '第二话标题', translatedLanguage: 'zh', pages: 18 },
            },
            {
              id: 'ch-1-zh',
              attributes: { chapter: '1', volume: '1', title: '', translatedLanguage: 'zh', pages: 24 },
            },
            {
              id: 'ch-ext',
              attributes: { chapter: '3', title: 'External', translatedLanguage: 'en', pages: 10, externalUrl: 'https://other.example/3' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });

    const comic = makeComic();
    const source = { id: 'md-src', catalogUrl: 'https://api.mangadex.org/manga', mediaKind: 'comic' as const };
    const res1 = await fetchComicChapterPreviewList({
      book: comic,
      source,
      catalog: { protocol: 'mangadex_v5', sourceName: 'MangaDex' },
      fetchImpl: fetchMock,
    });

    expect(res1.isOnlineStream).toBe(true);
    expect(res1.chapters).toEqual([
      { index: 0, id: 'ch-1-zh', title: '第 1 话', chapterNumber: '1', volume: '1', language: 'zh', pagesCount: 24 },
      { index: 1, id: 'ch-2-zh', title: '第 2 话 · 第二话标题', chapterNumber: '2', volume: '1', language: 'zh', pagesCount: 18 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // 修改返回值也不会污染缓存
    res1.chapters[0]!.title = 'MUTATED';
    const res2 = await fetchComicChapterPreviewList({
      book: comic,
      source,
      catalog: { protocol: 'mangadex_v5', sourceName: 'MangaDex' },
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res2.chapters[0]!.title).toBe('第 1 话');
  });

  it('loads MangaDex chapters from the local backend on the first request', async () => {
    const fetchSpy = vi.fn(async (url: string, _init?: RequestInit) => {
      expect(new URL(url).origin).toBe('http://localhost:8081');
      return new Response(
        JSON.stringify({
          total: 1,
          data: [
            { id: 'c1', attributes: { chapter: '1', translatedLanguage: 'zh', pages: 10 } },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    });
    vi.stubGlobal('window', {
      location: { hostname: 'localhost', origin: 'http://localhost:8081' },
    });
    vi.stubGlobal('document', {});
    vi.stubGlobal('__DEV__', true);
    vi.stubGlobal('fetch', fetchSpy);

    const preview = await fetchComicChapterPreviewList({
      book: makeComic(),
      source: { id: 'md-web', catalogUrl: 'https://api.mangadex.org/manga', mediaKind: 'comic' },
      catalog: { protocol: 'mangadex_v5', sourceName: 'MangaDex' },
    });

    expect(preview.chapters).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledOnce();
    const relay = new URL(fetchSpy.mock.calls[0]![0]);
    expect(relay.pathname).toBe('/__dev_opds_proxy');
    expect(new URL(relay.searchParams.get('url')!).pathname).toBe('/manga/11111111-2222-3333-4444-555555555555/feed');
  });

  it('shows published Pepper&Carrot chapters and rejects a failed preview instead of inventing chapters', async () => {
    const book = makeBook({
      id: 'peppercarrot-complete-series',
      format: 'comic',
      chapterCount: 3,
      downloadUrl: 'https://www.peppercarrot.com/0_sources/episodes.json?lumitalk_pc_mode=all',
    });
    const source = {
      id: 'pc-src',
      catalogUrl: 'https://www.peppercarrot.com/0_sources/episodes.json',
      mediaKind: 'comic' as const,
    };

    const okFetch = vi.fn(async () =>
      new Response(
        JSON.stringify([
          { name: 'ep01_Potion-of-Flight', total_pages: 5, translated_languages: ['en', 'cn'] },
          { name: 'ep02_Rainbow-Potions', total_pages: 6, translated_languages: ['cn'] },
        ]),
        { status: 200 }
      )
    );
    const okRes = await fetchComicChapterPreviewList({
      book,
      source,
      catalog: { protocol: 'peppercarrot_json', sourceName: 'Pepper&Carrot' },
      fetchImpl: okFetch,
    });
    expect(okRes.totalCount).toBe(2);
    expect(okRes.chapters[0]).toMatchObject({
      index: 0,
      id: 'ep01_Potion-of-Flight',
      language: 'cn',
      pagesCount: 5,
    });

    clearComicPreviewCache();
    const failFetch = vi.fn(async () => new Response('down', { status: 503 }));
    await expect(fetchComicChapterPreviewList({
      book,
      source,
      catalog: { protocol: 'peppercarrot_json', sourceName: 'Pepper&Carrot' },
      fetchImpl: failFetch,
    })).rejects.toThrow('HTTP 503');
    const retried = await fetchComicChapterPreviewList({
      book,
      source,
      catalog: { protocol: 'peppercarrot_json', sourceName: 'Pepper&Carrot' },
      fetchImpl: okFetch,
    });
    expect(retried.chapters.map(({ id }) => id)).toEqual(['ep01_Potion-of-Flight', 'ep02_Rainbow-Potions']);
    expect(okFetch).toHaveBeenCalledTimes(2);
  });

  it('extracts recent strip items for comic_rss', async () => {
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel><title>Test Comic</title>
        <item><guid>g1</guid><title>Strip One</title><description><![CDATA[<img src="https://example.com/1.png" alt="joke1" />]]></description></item>
        <item><guid>g2</guid><title>Strip Two</title><description><![CDATA[<img src="https://example.com/2.png" />]]></description></item>
      </channel></rss>`;
    const fetchMock = vi.fn(async () => new Response(rssXml, { status: 200 }));
    const res = await fetchComicChapterPreviewList({
      book: makeBook({
        id: 'rss-col',
        format: 'comic',
        downloadUrl: 'https://xkcd.com/rss.xml?lumitalk_rss_mode=all',
      }),
      source: { id: 'rss-src', catalogUrl: 'https://xkcd.com/rss.xml', mediaKind: 'comic' },
      catalog: { protocol: 'comic_rss', sourceName: 'XKCD' },
      fetchImpl: fetchMock,
    });
    expect(res.totalCount).toBe(2);
    expect(res.chapters.map((c) => c.title)).toEqual(['Strip One', 'Strip Two']);
  });

  it('evicts oldest entry when LRU cache exceeds 30 entries', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          total: 1,
          data: [{ id: 'ch1', attributes: { chapter: '1', translatedLanguage: 'zh', pages: 5 } }],
        }),
        { status: 200 }
      )
    );
    const source = { id: 'lru-src', catalogUrl: 'https://api.mangadex.org/manga', mediaKind: 'comic' as const };
    for (let i = 0; i < COMIC_PREVIEW_CACHE_MAX + 1; i += 1) {
      await fetchComicChapterPreviewList({
        book: makeComic({
          id: `md-10000000-0000-0000-0000-${String(i).padStart(12, '0')}`,
          downloadUrl: `https://api.mangadex.org/manga/10000000-0000-0000-0000-${String(i).padStart(12, '0')}/feed`,
        }),
        source,
        catalog: { protocol: 'mangadex_v5', sourceName: 'MD' },
        fetchImpl: fetchMock,
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(COMIC_PREVIEW_CACHE_MAX + 1);

    // 重新请求第 0 条应因淘汰而重新触发 fetch；请求第 30 条应命中缓存
    await fetchComicChapterPreviewList({
      book: makeComic({
        id: 'md-10000000-0000-0000-0000-000000000030',
        downloadUrl: 'https://api.mangadex.org/manga/10000000-0000-0000-0000-000000000030/feed',
      }),
      source,
      catalog: { protocol: 'mangadex_v5', sourceName: 'MD' },
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(COMIC_PREVIEW_CACHE_MAX + 1);

    await fetchComicChapterPreviewList({
      book: makeComic({
        id: 'md-10000000-0000-0000-0000-000000000000',
        downloadUrl: 'https://api.mangadex.org/manga/10000000-0000-0000-0000-000000000000/feed',
      }),
      source,
      catalog: { protocol: 'mangadex_v5', sourceName: 'MD' },
      fetchImpl: fetchMock,
    });
    expect(fetchMock).toHaveBeenCalledTimes(COMIC_PREVIEW_CACHE_MAX + 2);
  });

  it('rejects unsafe downloadUrl and aborts slow requests after 8s timeout', async () => {
    const fetchMock = vi.fn();
    await expect(
      fetchComicChapterPreviewList({
        book: makeComic({
          downloadUrl: 'http://api.mangadex.org/manga/1111/feed',
        }),
        source: { id: 'bad', catalogUrl: 'https://api.mangadex.org/manga', mediaKind: 'comic' },
        fetchImpl: fetchMock,
      })
    ).rejects.toThrow('安全规范');
    expect(fetchMock).not.toHaveBeenCalled();

    vi.useFakeTimers();
    const slowFetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        })
    );
    const pending = fetchComicChapterPreviewList({
      book: makeComic({ id: 'md-99999999-0000-0000-0000-000000000001', downloadUrl: undefined }),
      source: { id: 'slow', catalogUrl: 'https://api.mangadex.org/manga', mediaKind: 'comic' },
      catalog: { protocol: 'mangadex_v5', sourceName: 'MD' },
      fetchImpl: slowFetch,
    });
    const assertion = expect(pending).rejects.toThrow('超时');
    await vi.advanceTimersByTimeAsync(8_100);
    await assertion;
  });

  it('supports offset/limit chapter pagination with hasMoreChapters and nextOffset', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const parsed = new URL(url);
      const offset = Number(parsed.searchParams.get('offset') ?? '0');
      const limit = Number(parsed.searchParams.get('limit') ?? '60');
      const slice = Array.from({ length: Math.min(limit, 5 - offset) }, (_, i) => ({
        id: `ch-${offset + i + 1}`,
        attributes: {
          chapter: String(offset + i + 1),
          translatedLanguage: 'zh',
          pages: 16,
        },
      }));
      return Response.json({ total: 5, data: slice });
    });

    const source = { id: 'md-page', catalogUrl: 'https://api.mangadex.org/manga', mediaKind: 'comic' as const };
    const page1 = await fetchComicChapterPreviewList({
      book: makeComic(),
      source,
      catalog: { protocol: 'mangadex_v5', sourceName: 'MD' },
      offset: 0,
      limit: 2,
      fetchImpl: fetchMock,
    });
    expect(page1.chapters.map((c) => c.id)).toEqual(['ch-1', 'ch-2']);
    expect(page1.hasMoreChapters).toBe(true);
    expect(page1.nextOffset).toBe(2);

    const page2 = await fetchComicChapterPreviewList({
      book: makeComic(),
      source,
      catalog: { protocol: 'mangadex_v5', sourceName: 'MD' },
      offset: 2,
      limit: 2,
      fetchImpl: fetchMock,
    });
    expect(page2.chapters.map((c) => c.index)).toEqual([2, 3]);
    expect(page2.hasMoreChapters).toBe(true);
    expect(page2.nextOffset).toBe(4);

    const page3 = await fetchComicChapterPreviewList({
      book: makeComic(),
      source,
      catalog: { protocol: 'mangadex_v5', sourceName: 'MD' },
      offset: 4,
      limit: 2,
      fetchImpl: fetchMock,
    });
    expect(page3.chapters.map((c) => c.id)).toEqual(['ch-5']);
    expect(page3.hasMoreChapters).toBe(false);
    expect(page3.nextOffset).toBeUndefined();
  });

  it('resolves single-chapter pages on demand for MangaDex, Pepper&Carrot, and RSS comics', async () => {
    // 1) MangaDex at-home resolution + caching + dataSaver
    const mdFetch = vi.fn(async () =>
      Response.json({
        baseUrl: 'https://uploads.mangadex.org',
        chapter: {
          hash: 'abc123',
          data: ['p1.png', 'p2.png'],
          dataSaver: ['p1-s.jpg', 'p2-s.jpg'],
        },
      })
    );
    const mdSource = { id: 'md-s', catalogUrl: 'https://api.mangadex.org/manga' };
    const mdChapter = { index: 0, id: 'chap-uuid-1', title: '第 1 话' };
    const mdPages1 = await resolveOnlineComicChapterPages({
      protocol: 'mangadex_v5',
      book: makeComic(),
      source: mdSource,
      chapter: mdChapter,
      fetchImpl: mdFetch,
    });
    const mdPages2 = await resolveOnlineComicChapterPages({
      protocol: 'mangadex_v5',
      book: makeComic(),
      source: mdSource,
      chapter: mdChapter,
      fetchImpl: mdFetch,
    });
    expect(mdPages1).toHaveLength(2);
    expect(mdPages1[0]?.src).toBe('https://uploads.mangadex.org/data/abc123/p1.png');
    expect(mdPages2[0]?.src).toBe(mdPages1[0]?.src);
    expect(mdFetch).toHaveBeenCalledTimes(1);

    const mdSaverPages = await resolveOnlineComicChapterPages({
      protocol: 'mangadex_v5',
      book: makeComic(),
      source: mdSource,
      chapter: mdChapter,
      dataSaver: true,
      fetchImpl: mdFetch,
    });
    expect(mdSaverPages[0]?.src).toBe('https://uploads.mangadex.org/data-saver/abc123/p1-s.jpg');
    expect(mdFetch).toHaveBeenCalledTimes(2);

    // 2) Pepper&Carrot on-demand resolution
    const pcFetch = vi.fn(async () =>
      Response.json([
        { name: 'ep01_Potion-of-Flight', total_pages: 3, translated_languages: ['en', 'cn'] },
        { name: 'ep02_Rainbow-Potions', total_pages: 2, translated_languages: ['cn'] },
      ])
    );
    const pcPages = await resolveOnlineComicChapterPages({
      protocol: 'peppercarrot_json',
      book: makeBook({
        id: 'peppercarrot-complete-series',
        format: 'comic',
        downloadUrl: 'https://www.peppercarrot.com/0_sources/episodes.json?lumitalk_pc_mode=all',
      }),
      source: { id: 'pc', catalogUrl: 'https://www.peppercarrot.com/0_sources/episodes.json' },
      chapter: { index: 1, id: 'ep02_Rainbow-Potions', title: '第 2 话' },
      fetchImpl: pcFetch,
    });
    expect(pcPages).toHaveLength(2);
    expect(pcPages[0]?.src).toContain('/ep02_Rainbow-Potions/hi-res/cn_');
    expect(pcPages[0]?.fallbackSrc).toContain('/ep02_Rainbow-Potions/low-res/cn_');

    // 3) Comic RSS on-demand resolution
    const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel><title>Geek Strip</title>
        <item><guid>strip-1</guid><title>First</title><description><![CDATA[<img src="https://img.example.com/a.png" alt="punchline" />]]></description></item>
        <item><guid>strip-2</guid><title>Second</title><description><![CDATA[<img src="https://img.example.com/b.png" /><img src="https://img.example.com/c.png" />]]></description></item>
      </channel></rss>`;
    const rssFetch = vi.fn(async () => new Response(rssXml, { status: 200 }));
    const rssPages = await resolveOnlineComicChapterPages({
      protocol: 'comic_rss',
      book: makeBook({
        id: 'rss-col',
        format: 'comic',
        downloadUrl: 'https://xkcd.com/rss.xml?lumitalk_rss_mode=all',
      }),
      source: { id: 'rss', catalogUrl: 'https://xkcd.com/rss.xml' },
      chapter: { index: 1, id: 'strip-2', title: 'Second' },
      fetchImpl: rssFetch,
    });
    expect(rssPages.map((p) => p.src)).toEqual([
      'https://img.example.com/b.png',
      'https://img.example.com/c.png',
    ]);
    // Unsupported protocol reuses same cached pages regardless of dataSaver flag (no spurious refetch)
    const rssPagesWithSaver = await resolveOnlineComicChapterPages({
      protocol: 'comic_rss',
      book: makeBook({
        id: 'rss-col',
        format: 'comic',
        downloadUrl: 'https://xkcd.com/rss.xml?lumitalk_rss_mode=all',
      }),
      source: { id: 'rss', catalogUrl: 'https://xkcd.com/rss.xml' },
      chapter: { index: 1, id: 'strip-2', title: 'Second' },
      dataSaver: true,
      fetchImpl: rssFetch,
    });
    expect(rssPagesWithSaver.map((p) => p.src)).toEqual(rssPages.map((p) => p.src));
    expect(rssFetch).toHaveBeenCalledTimes(1);
  });
});

describe('comicWatchHistory persistence, follow toggle, and LRU', () => {
  it('saves reading progress, toggles follow without losing progress, and enforces 80-item LRU', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: vi.fn((k: string) => store.get(k) ?? null),
      setItem: vi.fn((k: string, v: string) => { store.set(k, v); }),
      removeItem: vi.fn((k: string) => { store.delete(k); }),
      clear: vi.fn(() => { store.clear(); }),
      key: vi.fn(() => null),
      length: 0,
    });

    const followed = toggleComicFollow({
      sourceId: 'md',
      bookId: 'md-1',
      title: '葬送的芙莉莲',
      author: '山田钟人',
      coverUrl: 'https://uploads.mangadex.org/covers/1/a.jpg',
      protocol: 'mangadex_v5',
      comicReadingHint: 'manga_rtl',
    });
    expect(followed.followed).toBe(true);
    expect(isComicFollowed('md', 'md-1')).toBe(true);
    expect(store.has('lumitalk.comic.watchHistory.v1')).toBe(true);

    // Saving progress preserves followed: true
    const progressed = saveComicWatchRecord({
      sourceId: 'md',
      bookId: 'md-1',
      title: '葬送的芙莉莲',
      author: '山田钟人',
      coverUrl: 'https://uploads.mangadex.org/covers/1/a.jpg',
      chapterId: 'ch-3',
      chapterTitle: '第 3 话',
      chapterIndex: 2,
      pageIndex: 11,
      totalPages: 24,
      protocol: 'mangadex_v5',
    });
    expect(progressed.followed).toBe(true);
    expect(progressed.pageIndex).toBe(11);

    // Toggling follow off preserves chapter progress
    const unfollowed = toggleComicFollow({
      sourceId: 'md',
      bookId: 'md-1',
      title: '葬送的芙莉莲',
      author: '山田钟人',
    });
    expect(unfollowed.followed).toBe(false);
    expect(unfollowed.chapterId).toBe('ch-3');
    expect(unfollowed.pageIndex).toBe(11);
    expect(isComicFollowed('md', 'md-1')).toBe(false);

    // Enforce 80-item LRU cap
    for (let i = 1; i <= 85; i += 1) {
      saveComicWatchRecord({
        sourceId: 'src-c',
        bookId: `comic-${i}`,
        title: `漫画 ${i}`,
        author: '作者',
        coverUrl: null,
        chapterId: 'c1',
        chapterTitle: '第 1 话',
        chapterIndex: 0,
        pageIndex: i,
        totalPages: 20,
      });
    }
    const list = loadComicWatchHistory();
    expect(list).toHaveLength(80);
    expect(list[0]?.bookId).toBe('comic-85');
    expect(getComicWatchRecord('src-c', 'comic-1')).toBeNull();
  });

  it('falls back cleanly to in-memory Map when localStorage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined);
    saveComicWatchRecord({
      sourceId: 'mem',
      bookId: 'b1',
      title: '离线测试漫',
      author: 'A',
      coverUrl: null,
      chapterId: 'c1',
      chapterTitle: '第 1 话',
      chapterIndex: 0,
      pageIndex: 4,
      totalPages: 12,
    });
    expect(getComicWatchRecord('mem', 'b1')?.pageIndex).toBe(4);
    expect(loadComicWatchHistory()).toHaveLength(1);
  });
});
