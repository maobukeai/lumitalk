import { describe, expect, it } from 'vitest';
import {
  buildComicDetailChapterCells,
  buildComicDetailHeroSummary,
  resolveComicDetailPrimaryCta,
} from '../../src/components/store/comicDetailLogic';

describe('comicDetailLogic (Scheme A Ice-Glass Hero Detail Sheet)', () => {
  it('distills noisy badge pills into a single status pill, concise count+language text, and clean byline', () => {
    const summary = buildComicDetailHeroSummary({
      author: '王小立',
      sourceName: '再漫画 内地国漫',
      modeLabel: '条漫',
      languageLabel: '简中',
      totalChaptersCount: 24,
      isOnlineComic: true,
      hasNoReadableChapters: false,
      followed: false,
      imported: false,
    });

    expect(summary).toEqual({
      statusPill: { label: '连载直读', tone: 'accent' },
      countLangText: '共 24 话 · 简中',
      byline: '王小立 · 再漫画 内地国漫 · 条漫',
    });

    const followedSummary = buildComicDetailHeroSummary({
      author: '王小立',
      sourceName: '再漫画',
      totalChaptersCount: 24,
      isOnlineComic: true,
      hasNoReadableChapters: false,
      followed: true,
      imported: false,
    });
    expect(followedSummary.statusPill).toEqual({ label: '已追漫', tone: 'accent' });

    const unavailable = buildComicDetailHeroSummary({
      totalChaptersCount: 0,
      isOnlineComic: true,
      hasNoReadableChapters: true,
      followed: true,
      imported: false,
    });
    expect(unavailable.statusPill).toEqual({ label: '暂无可读章节', tone: 'muted' });
  });

  it('derives accurate primary CTA labels for online resume, fresh start, unavailable, and local CBZ', () => {
    expect(
      resolveComicDetailPrimaryCta({
        isOnlineComic: true,
        hasNoReadableChapters: false,
        watchRecord: null,
      })
    ).toEqual({ label: '开始阅读', disabled: false });

    expect(
      resolveComicDetailPrimaryCta({
        isOnlineComic: true,
        hasNoReadableChapters: false,
        watchRecord: { chapterId: 'ch-9', chapterIndex: 8, pageIndex: 2 },
      })
    ).toEqual({ label: '继续阅读 · 第 9 话', disabled: false });

    expect(
      resolveComicDetailPrimaryCta({
        isOnlineComic: true,
        hasNoReadableChapters: true,
      })
    ).toEqual({ label: '暂无可读章节', disabled: true });

    expect(
      resolveComicDetailPrimaryCta({
        isOnlineComic: false,
        hasNoReadableChapters: false,
        addingToShelf: true,
      })
    ).toEqual({ label: '正在下载…', disabled: true });
  });

  it('parses deduplicated chapter badges & real titles, preserves canonical index on desc sort, and marks active chapter', () => {
    const chapters = [
      { index: 0, id: 'c1', title: '01 相遇之后', chapterNumber: '01' },
      { index: 1, id: 'c2', title: '02 兔兔帽几三则+戳手指大赛', chapterNumber: '02' },
      { index: 2, id: 'c9', title: '09 一些节约', chapterNumber: '09' },
    ];

    const asc = buildComicDetailChapterCells({
      chapters,
      order: 'asc',
      activeChapterId: 'c9',
    });
    expect(asc.map((c) => [c.badge, c.cleanTitle, c.isActive, c.canonicalIndex])).toEqual([
      ['01', '相遇之后', false, 0],
      ['02', '兔兔帽几三则+戳手指大赛', false, 1],
      ['09', '一些节约', true, 2],
    ]);

    const desc = buildComicDetailChapterCells({
      chapters,
      order: 'desc',
      activeChapterIndex: 1,
    });
    expect(desc.map((c) => [c.badge, c.canonicalIndex, c.isActive])).toEqual([
      ['09', 2, false],
      ['02', 1, true],
      ['01', 0, false],
    ]);
  });
});
