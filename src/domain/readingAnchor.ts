export interface ReadingAnchor {
  paragraphIndex: number;
  offset: number;
  /** 读到的页面，独立于标记为已读的小节数。 */
  pagePercent?: number;
  sectionCount?: number;
}

export function readerPagePercent(fraction?: number): number | undefined {
  return typeof fraction === 'number' && Number.isFinite(fraction) && fraction > 0 && fraction <= 1
    ? Math.max(1, Math.round(fraction * 100)) : undefined;
}

function positiveInteger(value: unknown, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max;
}

export function readingAnchor(value: unknown): { readingAnchor?: ReadingAnchor } {
  const anchor = value as Partial<ReadingAnchor> | null;
  const index = anchor?.paragraphIndex;
  const offset = anchor?.offset;
  const page = anchor?.pagePercent;
  const count = anchor?.sectionCount;
  const pageInfo = positiveInteger(page, 100) && positiveInteger(count, 1_000_000)
    ? { pagePercent: page, sectionCount: count } : undefined;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > 100_000 ||
      typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > 10_000_000 ||
      (index === 0 && offset === 0 && !pageInfo)) return {};
  return { readingAnchor: { paragraphIndex: index, offset, ...pageInfo } };
}

/** 续读位置与读完的小节占比不同。增删章节后，旧的全书百分比不再适用。 */
export function shelfReadingStatus(
  book: { readProgressPercent: number; totalCards: number },
  saved?: { cardId: string; readingAnchor?: ReadingAnchor },
  comic?: { pageIndex: number; totalPages: number; sectionIndex: number },
) {
  if (saved?.cardId && comic && comic.sectionIndex >= 0 && comic.sectionIndex < book.totalCards &&
      comic.pageIndex >= 0 && comic.pageIndex < comic.totalPages) {
    const page = comic.pageIndex + 1;
    const fraction = (comic.sectionIndex + page / comic.totalPages) / book.totalCards;
    // 条长表示全书位置，各节权重相同。页码始终为本节实际位置。
    const percent = fraction === 1 ? 100 : Math.max(1, Math.min(99, Math.round(fraction * 100)));
    return { percent, label: page + '/' + comic.totalPages + ' 页' };
  }
  const anchor = saved?.readingAnchor;
  if (saved?.cardId && anchor?.sectionCount === book.totalCards && positiveInteger(anchor.pagePercent, 100)) {
    return { percent: anchor.pagePercent, label: '读到 ' + anchor.pagePercent + '%' };
  }
  if (book.readProgressPercent > 0) {
    return { percent: book.readProgressPercent, label: '已读 ' + book.readProgressPercent + '%' };
  }
  return { percent: 0, label: saved?.cardId ? '阅读中' : '未开始' };
}

export function chapterStart(
  chapters: readonly { chapterIndex: number; cards: readonly { id: string }[] }[],
  index: number | null
): string {
  // Older links to the beginning of a book used zero. Chapters may be sparsely loaded.
  const chapter = index === 0 ? chapters[0] : chapters.find(ch => ch.chapterIndex === index);
  return chapter?.cards[0]?.id ?? '';
}

export function resumeLocation(id: string, position?: ReadingAnchor): string {
  const anchor = readingAnchor(position).readingAnchor;
  return anchor && (anchor.paragraphIndex || anchor.offset)
    ? id + '#p-' + anchor.paragraphIndex + ':' + anchor.offset : id;
}

export function finishedSection(previous: number, next: number, jumping: boolean): boolean {
  return !jumping && previous >= 0 && next === previous + 1;
}
