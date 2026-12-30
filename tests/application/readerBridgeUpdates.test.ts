import { describe, expect, it } from 'vitest';
import {
  applyReaderNotesChange, readerDynamicPatch, readerNotesChange,
} from '../../src/components/reader/readerBridgeUpdates';

describe('手机阅读器动态消息', () => {
  const previous = {
    bookmarkedCardIds: [] as string[], completedCardIds: ['done'],
    bookReadingNotes: Array.from({ length: 240 }, (_, i) => ({ id: String(i), note: '摘记'.repeat(36) })),
    webnovelContinuation: { loadedChapters: 5, totalChapters: 6, loading: false },
    searchLocate: { cardId: 'raw', offset: 90, requestId: 1 },
    audiobookParagraphIndex: 2, modalOpen: true, hostThemeMode: 'day', hostPreset: 'warm',
  };

  it('无差异时不发消息，同一条搜索结果再次点击可以重新定位', () => {
    expect(readerDynamicPatch(previous, {
      ...previous, completedCardIds: ['done'], searchLocate: { ...previous.searchLocate },
      webnovelContinuation: { ...previous.webnovelContinuation }, bookReadingNotes: [...previous.bookReadingNotes],
    })).toBeNull();
    const searchLocate = { ...previous.searchLocate, requestId: 2 };
    expect(readerDynamicPatch(previous, { ...previous, searchLocate })).toEqual({ searchLocate });
  });

  it('批注很多时仍只发送书签或朗读变化', () => {
    const patch = readerDynamicPatch(previous, { ...previous, bookmarkedCardIds: ['raw'] });
    expect(patch).toEqual({ bookmarkedCardIds: ['raw'] });
    expect(Buffer.byteLength(JSON.stringify({ type: 'patchDyn', patch }))).toBe(57);
    expect(readerDynamicPatch(previous, { ...previous, audiobookParagraphIndex: 80 }))
      .toEqual({ audiobookParagraphIndex: 80 });
  });

  it('改动和清空字段可以在一条消息中原样到达', () => {
    const bookReadingNotes = previous.bookReadingNotes.slice();
    bookReadingNotes[0] = { id: '0', note: '修改' };
    const patch = readerDynamicPatch(previous, {
      ...previous, bookReadingNotes, searchLocate: null, modalOpen: undefined, completedCardIds: [],
    });
    expect(JSON.parse(JSON.stringify(patch))).toEqual({
      bookReadingNotes, searchLocate: null, modalOpen: null, completedCardIds: [],
    });
  });

  it('配色和明暗模式始终成对到达', () => {
    expect(readerDynamicPatch(previous, { ...previous, hostPreset: 'blue' }))
      .toEqual({ hostPreset: 'blue', hostThemeMode: 'day' });
    expect(readerDynamicPatch(previous, { ...previous, hostThemeMode: 'night' }))
      .toEqual({ hostPreset: 'warm', hostThemeMode: 'night' });
  });

  it('增删和改色可在保留未变对象的前提下重放，长列表只传一条', () => {
    const before = previous.bookReadingNotes;
    const edited = { ...before[135]!, note: '改了一条' };
    const after = before.slice();
    after[135] = edited;
    const patch = readerNotesChange(before, after, 12)!;
    expect(patch).toEqual({ start: 135, revision: 12, length: before.length, remove: 1, items: [edited] });
    expect(applyReaderNotesChange(before, 12, patch)).toEqual(after);
    expect(applyReaderNotesChange(before, 12, patch)?.[136]).toBe(before[136]);
    expect(readerNotesChange(before, [...before], 3)).toBeUndefined();
    expect(readerNotesChange(before, [], 3)).toBeUndefined();
    expect(readerNotesChange(before, [{ id: 'different', note: '全量' }], 0)).toBeUndefined();
    for (let start = 0; start < 10; start++) {
      for (let remove = 0; remove <= 10 - start; remove++) {
        for (const items of [[], [edited], [edited, edited]]) {
          const result = before.slice();
          result.splice(start, remove, ...items);
          const change = readerNotesChange(before, result, 25);
          if (!change) expect(result).toEqual(before);
          else expect(applyReaderNotesChange(before, 25, change)).toEqual(result);
        }
      }
    }
  });

  it('版本过期、长度错误或越界时请求全量刷新，不能删错行', () => {
    const before = previous.bookReadingNotes;
    const patch = readerNotesChange(before, before.slice(1), 10)!;
    expect(applyReaderNotesChange(before, 11, patch)).toBeNull();
    expect(applyReaderNotesChange(before.slice(1), 10, patch)).toBeNull();
    expect(applyReaderNotesChange(before, 10, { ...patch, remove: -1 })).toBeNull();
    expect(applyReaderNotesChange(before, 10, { ...patch, start: before.length })).toBeNull();
    expect(applyReaderNotesChange(before, 10, { ...patch, start: 0.4 })).toBeNull();
  });
});
