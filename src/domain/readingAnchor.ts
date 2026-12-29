export interface ReadingAnchor {
  paragraphIndex: number;
  offset: number;
}

export function readingAnchor(value: unknown): { readingAnchor?: ReadingAnchor } {
  const anchor = value as Partial<ReadingAnchor> | null;
  const index = anchor?.paragraphIndex;
  const offset = anchor?.offset;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index > 100_000 ||
      typeof offset !== 'number' || !Number.isInteger(offset) || offset < 0 || offset > 10_000_000 ||
      (index === 0 && offset === 0)) return {};
  return { readingAnchor: { paragraphIndex: index, offset } };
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
  return anchor ? id + '#p-' + anchor.paragraphIndex + ':' + anchor.offset : id;
}

export function finishedSection(previous: number, next: number, jumping: boolean): boolean {
  return !jumping && previous >= 0 && next === previous + 1;
}
