/**
 * 在线 TXT 网文的「完整章节目录」模型。
 *
 * 目录只保存章节元数据（序号 / 标题 / 章节页地址），不保存正文；
 * 正文仍由阅读器按批懒加载进知识库。目录用于在导入后立即展示整本书的
 * 目录结构，并记录哪些章节已经载入正文。
 */

export interface WebnovelDirectoryChapter {
  /** 1-based 全书章节序号，与已载入章节的 chapterIndex 对齐 */
  index: number;
  /** 原站章节 ID（同书内唯一） */
  id: string;
  title: string;
  /** 原站章节页地址（仅元数据，不预抓正文） */
  url: string;
}

/** 阅读器只需目录文字和序号。章节地址留在负责加载的宿主侧。 */
export interface WebnovelTocDirectory {
  totalChapters: number;
  chapters: readonly Pick<WebnovelDirectoryChapter, 'index' | 'title'>[];
}

export interface WebnovelDirectory {
  version: 1;
  /** 清理掉 lumitalk_preview 后的作品页地址，用于后续续抓 */
  sourceUrl: string;
  sourceLabel: string;
  bookTitle: string;
  bookAuthor: string;
  totalChapters: number;
  fetchedAt: string;
  chapters: WebnovelDirectoryChapter[];
}

export function collectLoadedWebnovelChapterIndexes(
  chapters: readonly { chapterIndex: number }[]
): Set<number> {
  const loaded = new Set<number>();
  for (const chapter of chapters) {
    if (Number.isFinite(chapter.chapterIndex) && chapter.chapterIndex >= 1) {
      loaded.add(Math.floor(chapter.chapterIndex));
    }
  }
  return loaded;
}

/**
 * 把完整目录与已载入正文的章节合并成目录列表项：
 * - 已载入的章节保留原章节对象（含知识卡），供目录展开小节；
 * - 未载入的章节只输出标题与序号，点击后按批懒加载；
 * - 没有完整目录时退化为原有「只列已载入章节」的行为；
 * - 目录之外的已载入章节追加在末尾，避免内容丢失。
 */
export type WebnovelTocEntry<TChapter extends { chapterIndex: number; chapterTitle: string }> =
  | { kind: 'loaded'; index: number; title: string; chapter: TChapter }
  | { kind: 'pending'; index: number; title: string };

export function buildWebnovelTocEntries<
  TChapter extends { chapterIndex: number; chapterTitle: string },
>(
  chapters: readonly TChapter[],
  directory: WebnovelTocDirectory | null | undefined
): WebnovelTocEntry<TChapter>[] {
  if (!directory || directory.chapters.length === 0) {
    return chapters.map((chapter, position) => ({
      kind: 'loaded' as const,
      index: chapter.chapterIndex > 0 ? chapter.chapterIndex : position + 1,
      title: chapter.chapterTitle,
      chapter,
    }));
  }

  const loadedByIndex = new Map<number, TChapter>();
  for (const chapter of chapters) {
    if (chapter.chapterIndex > 0 && !loadedByIndex.has(chapter.chapterIndex)) {
      loadedByIndex.set(chapter.chapterIndex, chapter);
    }
  }

  const entries: WebnovelTocEntry<TChapter>[] = [];
  const consumed = new Set<TChapter>();
  const directoryIndexes = new Set<number>();
  for (const item of directory.chapters) {
    directoryIndexes.add(item.index);
    const loaded = loadedByIndex.get(item.index);
    if (loaded) {
      consumed.add(loaded);
      entries.push({
        kind: 'loaded',
        index: item.index,
        title: loaded.chapterTitle || item.title,
        chapter: loaded,
      });
    } else {
      entries.push({ kind: 'pending', index: item.index, title: item.title });
    }
  }

  for (const chapter of chapters) {
    if (consumed.has(chapter)) continue;
    if (chapter.chapterIndex > 0 && directoryIndexes.has(chapter.chapterIndex)) continue;
    entries.push({
      kind: 'loaded',
      index: chapter.chapterIndex > 0 ? chapter.chapterIndex : entries.length + 1,
      title: chapter.chapterTitle,
      chapter,
    });
  }
  return entries;
}
