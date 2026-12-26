import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSectionXhtml,
  buildVirtualFoliateBook,
  type FoliateAdapterChapter,
  type FoliateAdapterSection,
} from '../../src/components/reader/foliateBookAdapter';
import {
  DEFAULT_READER_VISUAL_PREFS,
  HIGHLIGHT_COLORS,
  WEREAD_THEMES,
  WEREAD_THEME_LIST,
  computeContrastRatio,
  loadNoteHighlightStyles,
  loadReaderVisualPrefs,
  removeNoteHighlightStyle,
  resolveWeReadTheme,
  saveNoteHighlightStyle,
  saveReaderVisualPrefs,
} from '../../src/components/reader/readerVisualPrefs';
import { KnowledgeItemSchema } from '../../src/domain/schemas';
import type { KnowledgeItem } from '../../src/domain/types';

function makeSampleCard(overrides: Partial<KnowledgeItem> = {}): KnowledgeItem {
  return KnowledgeItemSchema.parse({
    id: 'card-1',
    bookId: 'book-1',
    bookTitle: '换位沟通',
    bookAuthor: '山本昭生',
    dimension: 'expression',
    chapterIndex: 1,
    chapterTitle: '第一章 倾听不是沉默等待',
    sectionIndex: 1,
    sectionTitle: '让对方感到被听懂',
    title: '让对方感到被听懂',
    summary: '先接住情绪，再聊事实。',
    coreMechanism: '真正有效的倾听是确认对方的视角。',
    commonPitfall: '一上来就急着讲道理反驳。',
    exampleDialogue: '听起来这次临时加塞确实打乱了你的节奏。',
    mantra: '先跟后带，先情后理。',
    source: 'user',
    sourceLabel: '本地导入',
    mastery: 'new',
    nextReviewAt: null,
    reviewCount: 0,
    bookmarked: false,
    userNote: '',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    rawSourceText: '第一段：许多人以为倾听就是闭嘴。\n\n第二段：只有情绪被看见，理性通道才会打开。',
    ...overrides,
  });
}

describe('foliateBookAdapter', () => {
  it('builds valid semantic XHTML with aligned paragraph IDs for raw-source books', () => {
    const card = makeSampleCard();
    const chapter: FoliateAdapterChapter = {
      chapterId: 'ch-1',
      chapterIndex: 1,
      chapterTitle: '第一章 倾听不是沉默等待',
      cards: [card],
    };
    const section: FoliateAdapterSection = {
      card,
      chapter,
      globalIndex: 0,
      indexInChapter: 0,
    };

    const xhtml = buildSectionXhtml(section, 2, '换位沟通');
    expect(xhtml).toContain('xmlns="http://www.w3.org/1999/xhtml"');
    expect(xhtml).toContain('id="p-0"');
    expect(xhtml).toContain('data-para-idx="0"');
    expect(xhtml).toContain('id="p-1"');
    expect(xhtml).toContain('许多人以为倾听就是闭嘴。');
    expect(xhtml).toContain('理性通道才会打开。');
  });

  it('escapes XML special characters and falls back cleanly for structured guide cards without rawSourceText', () => {
    const card = makeSampleCard({
      id: 'card-struct',
      rawSourceText: '',
      title: 'A < B & "C"',
      summary: '核心摘要 <重点>',
    });
    const chapter: FoliateAdapterChapter = {
      chapterId: 'ch-2',
      chapterIndex: 2,
      chapterTitle: '结构化笔记',
      cards: [card],
    };
    const xhtml = buildSectionXhtml(
      { card, chapter, globalIndex: 1, indexInChapter: 0 },
      2,
      '测试书'
    );
    expect(xhtml).toContain('A &lt; B &amp; &quot;C&quot;');
    expect(xhtml).toContain('核心摘要 &lt;重点&gt;');
    expect(xhtml).toContain('核心原理');
    expect(xhtml).toContain('记忆口诀');
  });

  it('keeps a section counter intact while escaping the book title and preserving its text', () => {
    const title = '第一章 A < B · 第 12/20 节';
    const card = makeSampleCard({ title });
    const chapter = { chapterId: 'ch-1', chapterIndex: 1, chapterTitle: '第一章 A < B', cards: [card] };
    const xhtml = buildSectionXhtml({ card, chapter, globalIndex: 11, indexInChapter: 11 }, 20);
    expect(xhtml).toContain('第一章 A &lt; B <span class="lt-section-number">· 第 12/20 节</span>');
    expect(xhtml).toContain('<title>第一章 A &lt; B · 第 12/20 节</title>');
  });

  it('builds a virtual FoliateBook with accurate TOC, section sizes, and href/fragment resolution', () => {
    const c1 = makeSampleCard({ id: 'sec-1', title: '序章' });
    const c2 = makeSampleCard({ id: 'sec-2', chapterIndex: 2, chapterTitle: '第二章 提问', title: '用怎么代替为什么' });
    const ch1: FoliateAdapterChapter = {
      chapterId: 'ch-1',
      chapterIndex: 1,
      chapterTitle: '序章',
      cards: [c1],
    };
    const ch2: FoliateAdapterChapter = {
      chapterId: 'ch-2',
      chapterIndex: 2,
      chapterTitle: '第二章 提问',
      cards: [c2],
    };
    const sections: FoliateAdapterSection[] = [
      { card: c1, chapter: ch1, globalIndex: 0, indexInChapter: 0 },
      { card: c2, chapter: ch2, globalIndex: 1, indexInChapter: 0 },
    ];

    const vBook = buildVirtualFoliateBook({
      id: 'book-1',
      title: '换位沟通',
      author: '山本昭生',
      chapters: [ch1, ch2],
      sections,
    });

    expect(vBook.dir).toBe('ltr');
    expect(vBook.metadata.title).toBe('换位沟通');
    expect(vBook.toc).toHaveLength(2);
    expect(vBook.sections).toHaveLength(2);
    expect(vBook.sections[0]!.size).toBeGreaterThanOrEqual(240);
    expect(vBook.sections[1]!.loadMarkup()).toBe(buildSectionXhtml(sections[1]!, 2, '换位沟通'));

    const resolvedNoFrag = vBook.resolveHref('sec-2');
    expect(resolvedNoFrag?.index).toBe(1);
    expect(resolvedNoFrag?.anchor({} as Document)).toBe(0);

    const resolved = vBook.resolveHref('sec-2#p-1');
    expect(resolved?.index).toBe(1);
    const fakeEl = { id: 'p-1' } as unknown as Element;
    expect(
      resolved?.anchor({
        getElementById: (id: string) => (id === 'p-1' ? fakeEl : null),
      } as unknown as Document)
    ).toBe(fakeEl);
    expect(vBook.splitTOCHref('sec-2#p-1')).toEqual(['sec-2', 'p-1']);
    expect(vBook.resolveHref('missing-id')).toBeNull();

    vBook.destroy();
  });

  it('supports concurrent preloaded adjacent section Blob URLs and safe eviction/reloading', async () => {
    const cards = [1, 2, 3].map((i) =>
      makeSampleCard({
        id: `sec-${i}`,
        chapterIndex: i,
        chapterTitle: `第 ${i} 章`,
        title: `第 ${i} 节`,
        rawSourceText: `第 ${i} 节正文内容。`,
      })
    );
    const chapters: FoliateAdapterChapter[] = cards.map((c, idx) => ({
      chapterId: `ch-${idx + 1}`,
      chapterIndex: idx + 1,
      chapterTitle: c.chapterTitle ?? `第 ${idx + 1} 章`,
      cards: [c],
    }));
    const sections: FoliateAdapterSection[] = cards.map((c, idx) => ({
      card: c,
      chapter: chapters[idx]!,
      globalIndex: idx,
      indexInChapter: 0,
    }));

    const vBook = buildVirtualFoliateBook({
      id: 'book-preload',
      title: '预加载测试书',
      author: '测试作者',
      chapters,
      sections,
    });

    const url0 = await vBook.sections[0]!.load();
    const url1 = await vBook.sections[1]!.load();
    const url2 = await vBook.sections[2]!.load();

    // Adjacent preloaded sections keep distinct, cached Blob URLs simultaneously
    expect(url0).not.toBe(url1);
    expect(url1).not.toBe(url2);
    expect(await vBook.sections[1]!.load()).toBe(url1);

    // Unloading an evicted section does not affect neighboring preloaded URLs
    vBook.sections[0]!.unload();
    expect(await vBook.sections[1]!.load()).toBe(url1);
    expect(await vBook.sections[2]!.load()).toBe(url2);

    // Reloading a previously evicted section cleanly regenerates a fresh Blob URL
    const reloadedUrl0 = await vBook.sections[0]!.load();
    expect(reloadedUrl0).toBeTruthy();
    expect(reloadedUrl0).not.toBe(url0);

    vBook.destroy();
  });

  it('ships foliate-paginator with multi-slot preloading, live edge peek, and no destructive teardown-before-load', () => {
    const paginatorPath = resolve(
      process.cwd(),
      'public/vendor/foliate-js/paginator.js'
    );
    const source = readFileSync(paginatorPath, 'utf8');
    expect(source).toContain('get preloadedIndices()');
    expect(source).toContain('#schedulePreload()');
    expect(source).toContain('#syncPeekDuringDrag()');
    expect(source).toContain('#activateSlot(');
    expect(source).toContain('.slot[data-active="true"]');
    expect(source).toContain('.slot[data-peeking="true"]');
    expect(source).not.toContain('#createView()');
  });
});

describe('readerVisualPrefs', () => {
  it('keeps small page labels readable on every preset and custom paper', () => {
    const papers = [
      ...WEREAD_THEME_LIST.map(key => WEREAD_THEMES[key]),
      ...['#fffefe', '#abcdef', '#737373', '#777777', '#808080', '#080706'].map(paperBg =>
        resolveWeReadTheme('custom', { paperBg, ink: '#26231a' })
      ),
    ];
    for (const theme of papers) {
      for (const ink of [theme.inkMuted, theme.inkSubtle]) {
        expect(ink).toMatch(/^#[a-f\d]{6}$/i);
        expect(computeContrastRatio(theme.paperBg, ink)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('exposes all 10 editorial preset themes, custom theme resolver, and contrast calculation', () => {
    expect(WEREAD_THEME_LIST).toEqual([
      'white',
      'sepia',
      'kraft',
      'green',
      'sakura',
      'sky',
      'mist',
      'night',
      'slate',
      'oled',
    ]);
    for (const key of WEREAD_THEME_LIST) {
      expect(WEREAD_THEMES[key].paperBg).toMatch(/^#/);
      expect(WEREAD_THEMES[key].ink).toMatch(/^#/);
    }
    const customLight = resolveWeReadTheme('custom', { paperBg: '#F4EDE0', ink: '#2E261E' });
    expect(customLight.isDark).toBe(false);
    expect(customLight.paperBg).toBe('#F4EDE0');
    const customDark = resolveWeReadTheme('custom', { paperBg: '#121820', ink: '#C5D0DC' });
    expect(customDark.isDark).toBe(true);
    expect(computeContrastRatio('#FFFFFF', '#000000')).toBeGreaterThan(20);
    expect(Object.keys(HIGHLIGHT_COLORS)).toEqual(['amber', 'pink', 'mint', 'blue']);
    expect(loadReaderVisualPrefs()).toEqual(DEFAULT_READER_VISUAL_PREFS);
  });

  it('persists visual prefs (including texture, warmth, night theme, and custom colors) cleanly via localStorage', () => {
    const store = new Map<string, string>();
    const prevWin = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      },
    };
    try {
      saveReaderVisualPrefs({
        ...DEFAULT_READER_VISUAL_PREFS,
        dayPaperTheme: 'green',
        desktopLayout: 'single',
        brightness: 82,
        useKaiFont: true,
      });
      expect(loadReaderVisualPrefs()).toEqual({
        ...DEFAULT_READER_VISUAL_PREFS,
        dayPaperTheme: 'green',
        desktopLayout: 'single',
        brightness: 82,
        useKaiFont: true,
      });

      saveNoteHighlightStyle('note-1', { color: 'mint', style: 'highlight' });
      expect(loadNoteHighlightStyles()).toEqual({
        'note-1': { color: 'mint', style: 'highlight' },
      });

      const cfi = 'epubcfi(/6/2!/4/6/1,:6,:7)';
      saveNoteHighlightStyle('note-1', { color: 'mint', style: 'highlight', cfi });
      saveNoteHighlightStyle('note-1', { color: 'blue', style: 'underline' });
      expect(loadNoteHighlightStyles()['note-1']).toEqual({ color: 'blue', style: 'underline', cfi });

      removeNoteHighlightStyle('note-1');
      expect(loadNoteHighlightStyles()).toEqual({});
    } finally {
      (globalThis as { window?: unknown }).window = prevWin;
    }
  });
});
