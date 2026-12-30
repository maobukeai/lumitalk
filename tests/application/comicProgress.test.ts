import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMIC_PAGE_PROGRESS_STORAGE_KEY, clearComicPageProgress, loadComicPageProgress,
  removeComicPageProgress, saveComicPageProgress, subscribeComicPageProgress,
} from '../../src/components/reader/comicManifest';

const key = COMIC_PAGE_PROGRESS_STORAGE_KEY;
let raw: string | null;
const storage = {
  getItem: vi.fn((name: string) => name === key ? raw : null),
  setItem: vi.fn((name: string, value: string) => { if (name === key) raw = value; }),
  removeItem: vi.fn((name: string) => { if (name === key) raw = null; }),
};
const denied = (): never => { throw new Error('本机存储暂不可用'); };

beforeEach(() => {
  vi.stubGlobal('localStorage', storage);
  clearComicPageProgress();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function history(books: number, chapters: number) {
  return JSON.stringify(Object.fromEntries(Array.from({ length: books }, (_, i) => {
    const updatedAt = 100 + i;
    return ['book' + i, {
      seq: (i + 1) * chapters, updatedAt,
      chapters: Object.fromEntries(Array.from({ length: chapters }, (_, j) => [
        'chapter' + j, { pageIndex: j % 100, totalPages: 120, updatedAt, seq: i * chapters + j + 1 },
      ])),
    }];
  })));
}

describe('漫画页码的本地缓存和重试', () => {
  it('仅在最近的同一话、同一页跳过写盘，选择旧话仍更新阅读顺序', () => {
    const notify = vi.fn();
    const unsubscribe = subscribeComicPageProgress(notify);
    try {
      saveComicPageProgress('b', 'a', 4, 12);
      saveComicPageProgress('b', 'a', 4, 12);
      saveComicPageProgress('b', 'a', 4, 13);
      saveComicPageProgress('b', 'c', 3, 11);
      saveComicPageProgress('b', 'a', 4, 13);
      expect(storage.setItem).toHaveBeenCalledTimes(4);
      expect(notify).toHaveBeenCalledTimes(4);
      const { a, c } = JSON.parse(raw!).b.chapters;
      expect(a.seq).toBeGreaterThan(c.seq);
      expect(a.totalPages).toBe(13);
    } finally { unsubscribe(); }
    saveComicPageProgress('b', 'c', 6, 11);
    expect(notify).toHaveBeenCalledTimes(4);
  });

  it('存储恢复可写后，停在同一页也重试，并保留其他窗口新增记录', () => {
    raw = history(2, 2);
    storage.setItem.mockImplementationOnce(denied);
    saveComicPageProgress('book0', 'chapter1', 9, 14);
    expect(loadComicPageProgress('book0', 'chapter1')?.pageIndex).toBe(9);
    raw = history(3, 2);
    saveComicPageProgress('book0', 'chapter1', 9, 14);
    expect(JSON.parse(raw!).book0.chapters.chapter1.pageIndex).toBe(9);
    expect(loadComicPageProgress('book2', 'chapter1')?.pageIndex).toBe(1);
    expect(storage.setItem).toHaveBeenCalledTimes(2);
  });

  it('读取失败时不覆盖旧库，下一次翻页会合并临时记录', () => {
    raw = history(2, 3);
    storage.getItem.mockImplementationOnce(denied);
    saveComicPageProgress('b', 'first', 9, 14);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(loadComicPageProgress('b', 'first')?.pageIndex).toBe(9);
    saveComicPageProgress('b', 'second', 2, 12);
    expect(loadComicPageProgress('book1', 'chapter2')?.pageIndex).toBe(2);
    expect(JSON.parse(raw!).b.chapters.first.pageIndex).toBe(9);
  });

  it('临时删书不被旧库复活，也不误删其他书的页码', () => {
    raw = history(2, 2);
    storage.setItem.mockImplementationOnce(denied);
    expect(removeComicPageProgress(new Set(['book0']))).toBe(false);
    expect(loadComicPageProgress('book0', 'chapter0')).toBeNull();
    raw = history(3, 3);
    saveComicPageProgress('book1', 'chapter2', 3, 13);
    expect(loadComicPageProgress('book0', 'chapter0')).toBeNull();
    expect(loadComicPageProgress('book2', 'chapter2')?.pageIndex).toBe(2);
    expect(JSON.parse(raw!).book0).toBeUndefined();
  });

  it('外部更新、清除和替换存储后均读取最新值，返回值独立于缓存', () => {
    raw = history(1, 3);
    const copy = loadComicPageProgress('book0', 'chapter1')!;
    copy.pageIndex = 999;
    expect(loadComicPageProgress('book0', 'chapter1')?.pageIndex).toBe(1);
    raw = history(2, 3);
    expect(loadComicPageProgress('book1', 'chapter2')?.pageIndex).toBe(2);
    raw = null;
    expect(loadComicPageProgress('book0', 'chapter1')).toBeNull();
    vi.stubGlobal('localStorage', { ...storage, getItem: () => history(1, 3) });
    expect(loadComicPageProgress('book0', 'chapter2')?.pageIndex).toBe(2);
  });

  it('每本只保留最近 300 话，同毫秒翻页按顺序淘汰', () => {
    raw = history(1, 300);
    vi.spyOn(Date, 'now').mockReturnValue(100);
    saveComicPageProgress('book0', 'chapter0', 4, 120);
    saveComicPageProgress('book0', 'chapter300', 9, 120);
    expect(loadComicPageProgress('book0', 'chapter0')?.pageIndex).toBe(4);
    expect(loadComicPageProgress('book0', 'chapter1')).toBeNull();
    expect(Object.keys(JSON.parse(raw!).book0.chapters)).toHaveLength(300);
  });

  it('带引号、换行、中文或同名内置属性的书号和章节号可写入并冷读', () => {
    const ids = ['《海边》"第二册"\n附录', '__proto__', 'toString', 'constructor', '23'];
    ids.forEach((id, i) => saveComicPageProgress(id, id, i, 30));
    ids.forEach((id, i) => saveComicPageProgress(id, id, i + 5, 30));
    const persisted = raw!;
    expect(Object.keys(JSON.parse(persisted))).toHaveLength(ids.length);
    clearComicPageProgress();
    raw = persisted;
    ids.forEach((id, i) => expect(loadComicPageProgress(id, id)?.pageIndex).toBe(i + 5));
  });

  it('同一存储快照连续读取与翻页，保持其他书的进度', () => {
    const bench = !!process.env.QY_COMIC_PROGRESS_BENCH;
    const books = bench ? 80 : 4;
    const chapters = bench ? 300 : 12;
    raw = history(books, chapters);
    const bytes = raw.length;
    const activeBook = 'book' + (books - 1);
    const activeChapter = 'chapter' + (chapters - 1);
    const start = performance.now();
    expect(loadComicPageProgress(activeBook, activeChapter)?.totalPages).toBe(120);
    const cold = performance.now() - start;
    const samples = { read: [] as number[], save: [] as number[], repeat: [] as number[] };
    for (let n = 0; n < (bench ? 9 : 3); n++) {
      const t0 = performance.now();
      const first = loadComicPageProgress('book0', 'chapter0');
      const t1 = performance.now();
      saveComicPageProgress(activeBook, activeChapter, n + 1, 120);
      const t2 = performance.now();
      saveComicPageProgress(activeBook, activeChapter, n + 1, 120);
      const t3 = performance.now();
      samples.read.push(t1 - t0);
      samples.save.push(t2 - t1);
      samples.repeat.push(t3 - t2);
      expect(first?.pageIndex).toBe(0);
    }
    if (bench) {
      const median = (values: number[]) => Number(values.sort((a, b) => a - b)[4]!.toFixed(3));
      console.log(JSON.stringify({
        books, chapters, bytes, coldMs: Number(cold.toFixed(2)), readMs: median(samples.read),
        saveMs: median(samples.save), repeatMs: median(samples.repeat), writes: storage.setItem.mock.calls.length,
      }));
    }
    expect(loadComicPageProgress(activeBook, activeChapter)?.pageIndex).toBe(bench ? 9 : 3);
  });
});
