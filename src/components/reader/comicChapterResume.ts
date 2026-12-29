import type { ComicChapterPreviewResult } from '../../infrastructure/bookSource/comicPreviewClient';

// 有些来源返回的是原始页游标，翻译过滤后的章节序号不能直接作为 offset。
// 逐页保留连续目录，超过单次请求预算后允许用户从原游标继续。
const EXTRA_PAGE_BUDGET = 20;

type ComicChapterPosition =
  | { status: 'pending'; page: ComicChapterPreviewResult }
  | { status: 'ready'; page: ComicChapterPreviewResult; index: number };

export async function locateComicChapter({
  first, chapterId, chapterIndex, fetchPage, signal,
}: {
  first: ComicChapterPreviewResult;
  chapterId?: string;
  chapterIndex: number;
  fetchPage: (offset: number) => Promise<ComicChapterPreviewResult>;
  signal: AbortSignal;
}): Promise<ComicChapterPosition> {
  if (signal.aborted) throw new Error('已取消章节定位');
  const id = chapterId?.trim();
  const index = Number.isSafeInteger(chapterIndex) && chapterIndex >= 0 ? chapterIndex : 0;
  const loaded = new Map(first.chapters.map(chapter => [chapter.id, chapter]));
  let page = first;
  let offset = 0;
  let remaining = EXTRA_PAGE_BUDGET;
  while (id ? !loaded.has(id) : index >= loaded.size) {
    if (signal.aborted) throw new Error('已取消章节定位');
    if (!page.hasMoreChapters) {
      if (!id && !index && !loaded.size) break;
      throw new Error('未在目录中找到上次阅读的章节，已保留原进度。可重新加载，或返回详情页选话。');
    }
    const next = page.nextOffset;
    if (next === undefined || !Number.isSafeInteger(next) || next <= offset) {
      throw new Error('目录分页异常，已保留原进度。请重新加载目录。');
    }
    if (remaining-- === 0) {
      return { status: 'pending', page: { ...page, chapters: [...loaded.values()] } };
    }
    offset = next;
    page = await fetchPage(offset);
    if (signal.aborted) throw new Error('已取消章节定位');
    for (const chapter of page.chapters) {
      if (!loaded.has(chapter.id)) loaded.set(chapter.id, chapter);
    }
  }
  const chapters = [...loaded.values()];
  return {
    status: 'ready',
    page: { ...page, chapters },
    index: id ? chapters.findIndex(chapter => chapter.id === id) : index,
  };
}
