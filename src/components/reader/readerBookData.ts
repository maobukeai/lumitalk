import type { ReadableCard } from '../../domain/readingText';
import type { BookShelfItem, KnowledgeItem } from '../../domain/types';
import type { WebnovelTocDirectory } from '../../domain/webnovelDirectory';

export type ReaderCard = ReadableCard & Pick<KnowledgeItem, 'id' | 'sectionTitle' | 'localOnly'>;

export interface ReaderChapter {
  readonly chapterId: string;
  readonly chapterIndex: number;
  readonly chapterTitle: string;
  readonly cards: readonly ReaderCard[];
}

export interface ReaderSection {
  readonly card: ReaderCard;
  readonly chapter: ReaderChapter;
  readonly globalIndex: number;
  readonly indexInChapter: number;
}

type ReaderCover = Pick<BookShelfItem, 'id' | 'title' | 'author' | 'coverUri' | 'coverColor'>;
export interface ReaderBookData {
  book: ReaderCover & { chapters: readonly ReaderChapter[] };
  flatSections: readonly ReaderSection[];
  webnovelDirectory?: WebnovelTocDirectory | null;
}

const textFields = [
  'id', 'title', 'rawSourceText', 'summary', 'coreMechanism', 'lifeCase',
  'commonPitfall', 'exampleDialogue', 'mantra',
] as const;

/** 书架的进度、复习时间等变化不影响版面。换文或目录重排时，即使节数相同也要重新打开。 */
export function sameReaderSections(
  previous: readonly ReaderSection[],
  next: readonly ReaderSection[],
  includeTools = false,
): boolean {
  return previous === next || (previous.length === next.length && previous.every((before, i) => {
    const after = next[i]!;
    if (before === after) return true;
    if (before.indexInChapter !== after.indexInChapter || before.globalIndex !== after.globalIndex ||
        before.chapter.chapterId !== after.chapter.chapterId ||
        before.chapter.chapterIndex !== after.chapter.chapterIndex ||
        before.chapter.chapterTitle !== after.chapter.chapterTitle) return false;
    if (before.card === after.card) return true;
    if (includeTools && (before.card.localOnly !== after.card.localOnly ||
        before.card.sectionTitle !== after.card.sectionTitle)) return false;
    return textFields.every(key => before.card[key] === after.card[key]);
  }));
}

export function sameReaderBook(previous: ReaderBookData, next: ReaderBookData) {
  const a = previous.book;
  const b = next.book;
  return a.id === b.id && a.title === b.title && a.author === b.author &&
    a.coverUri === b.coverUri && a.coverColor === b.coverColor &&
    previous.webnovelDirectory === next.webnovelDirectory &&
    sameReaderSections(previous.flatSections, next.flatSections, true);
}

function packCard(card: ReaderCard): ReaderCard {
  const { id, title, sectionTitle, localOnly, rawSourceText, summary, coreMechanism,
    lifeCase, commonPitfall, exampleDialogue, mantra } = card;
  return { id, title, sectionTitle, localOnly, rawSourceText, summary, coreMechanism,
    lifeCase, commonPitfall, exampleDialogue, mantra };
}

/** 只投递阅读需要的字段，不重复展开书架上继续阅读、学习、练习所引用的章节。 */
export function packReaderBook({ book, flatSections, webnovelDirectory }: ReaderBookData) {
  const { id, title, author, coverUri, coverColor } = book;
  return {
    book: {
      id, title, author, coverUri, coverColor,
      chapters: book.chapters.map(({ chapterId, chapterIndex, chapterTitle, cards }) => ({
        chapterId, chapterIndex, chapterTitle, cardIds: cards.map(card => card.id),
      })),
    },
    flatSections: flatSections.map(({ card, chapter, globalIndex, indexInChapter }) => ({
      card: packCard(card), chapterId: chapter.chapterId, globalIndex, indexInChapter,
    })),
    webnovelDirectory: webnovelDirectory ? {
      totalChapters: webnovelDirectory.totalChapters,
      chapters: webnovelDirectory.chapters.map(({ index, title }) => ({ index, title })),
    } : null,
  };
}

export type BookPayload = ReturnType<typeof packReaderBook>;

export function hydrateBookPayload(payload: BookPayload): ReaderBookData {
  const cards = new Map(payload.flatSections.map(({ card }) => [card.id, card]));
  const chapters = payload.book.chapters.map(({ cardIds, ...meta }) => ({
    ...meta, cards: cardIds.map(id => cards.get(id)).filter((card): card is ReaderCard => !!card),
  }));
  const byChapter = new Map(chapters.map(chapter => [chapter.chapterId, chapter]));
  const flatSections: ReaderSection[] = [];
  for (const { chapterId, card, globalIndex, indexInChapter } of payload.flatSections) {
    const chapter = byChapter.get(chapterId);
    if (chapter) flatSections.push({ card, chapter, globalIndex, indexInChapter });
  }
  return {
    book: { ...payload.book, chapters }, flatSections, webnovelDirectory: payload.webnovelDirectory,
  };
}
