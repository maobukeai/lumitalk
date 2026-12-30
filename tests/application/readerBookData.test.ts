import { describe, expect, it } from 'vitest';
import { hydrateBookPayload, packReaderBook, sameReaderBook, sameReaderSections } from '../../src/components/reader/readerBookData';

function sample(chapterCount = 2, sections = 3) {
  const chapters = Array.from({ length: chapterCount }, (_, chapter) => ({
    chapterTitle: '第' + chapter + '章', chapterIndex: chapter + 1, chapterId: 'chapter' + chapter,
    cards: Array.from({ length: sections }, (_, section) => ({
      id: 'c' + chapter + '-' + section, title: '小节 ' + section,
      summary: '主题', coreMechanism: '要点', lifeCase: '案例', commonPitfall: '注意',
      exampleDialogue: '你好', mantra: '记忆', localOnly: true, sectionTitle: '第' + section + '节',
      rawSourceText: '正文编号(' + chapter + '/' + section + ') ' + '午后，窗外的麻雀落在树梢。'.repeat(160),
      userNote: '不需要传给排版引擎的备注', sourceLabel: '本地样书',
    })),
  }));
  const first = chapters[0]!;
  return {
    book: {
      id: 'book', title: '树梢', author: '测试用', coverColor: '#112233', chapters,
      continueChapter: first, continueCard: first.cards[0],
      readingContinueChapter: first, readingContinueCard: first.cards[0],
      practiceChapter: first, practiceCard: first.cards[0],
    },
    flatSections: chapters.flatMap((chapter, i) => chapter.cards.map((card, indexInChapter) => ({
      chapter, card, indexInChapter, globalIndex: i * sections + indexInChapter,
    }))),
    webnovelDirectory: { totalChapters: 999,
      chapters: [{ index: 999, title: '后续章节', url: 'https://reader.invalid/chapter/999' }] },
  };
}

describe('移动端阅读正文传输', () => {
  it('正文只出现一次，目录重用原卡片，不传无关备注、地址或推荐内容', () => {
    const source = sample();
    const packed = packReaderBook(source);
    const text = JSON.stringify(packed);
    expect(text.match(/正文编号/g)).toHaveLength(source.flatSections.length);
    expect(text).not.toMatch(/userNote|sourceLabel|https:|continueCard|practiceChapter|readingContinue/);
    const restored = hydrateBookPayload(JSON.parse(text));
    expect(restored.book.coverColor).toBe(source.book.coverColor);
    expect(restored.webnovelDirectory?.chapters).toEqual([{ index: 999, title: '后续章节' }]);
    expect(restored.flatSections[4]?.card).toBe(restored.book.chapters[1]?.cards[1]);
    expect(restored.flatSections[4]?.chapter).toBe(restored.book.chapters[1]);
    expect(restored.flatSections[4]?.card.localOnly).toBe(true);
    expect(sameReaderSections(source.flatSections, restored.flatSections, true)).toBe(true);
  });

  it('统计单章长文和多章节读物中的重复传输', () => {
    for (const count of [1, 12]) {
      const source = sample(count, 24);
      const packed = packReaderBook(source);
      const { chapters: _, ...oldMetadata } = source.book;
      const old = {
        book: { ...oldMetadata, chapters: packed.book.chapters },
        flatSections: source.flatSections.map(({ card, chapter, globalIndex, indexInChapter }) =>
          ({ card, chapterId: chapter.chapterId, globalIndex, indexInChapter })),
        webnovelDirectory: source.webnovelDirectory,
      };
      const before = Buffer.byteLength(JSON.stringify(old));
      const after = Buffer.byteLength(JSON.stringify(packed));
      if (process.env.QY_READER_BENCH) console.log({ count, sections: source.flatSections.length, before, after });
      expect(after / before).toBeLessThan(count === 1 ? 0.27 : 0.85);
    }
  });

  it('即使章节数和首尾 ID 相同，替换中段正文、排版或工具数据后仍同步', () => {
    const before = sample();
    const same = { ...before, flatSections: structuredClone(before.flatSections) };
    same.flatSections[2]!.card.userNote = '另一条未用于排版的备注';
    expect(sameReaderBook(before, same)).toBe(true);
    same.flatSections[2]!.card.localOnly = false;
    expect(sameReaderBook(before, same)).toBe(false);
    expect(sameReaderSections(before.flatSections, same.flatSections)).toBe(true);
    same.flatSections[2]!.card.localOnly = true;
    same.flatSections[2]!.card.rawSourceText = '相同 ID 的更新内容';
    expect(sameReaderBook(before, same)).toBe(false);
    expect(sameReaderSections(before.flatSections, same.flatSections)).toBe(false);
    expect(sameReaderBook(before, { ...before, book: { ...before.book, title: '改名' } })).toBe(false);
    expect(sameReaderBook(before, { ...before, webnovelDirectory: null })).toBe(false);
  });
});
