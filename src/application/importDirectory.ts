import type { PreviewDocumentCard } from './knowledgeUseCases';
import { localMatcher } from './librarySearch';

export interface ImportChapter {
  key: string;
  chapterIndex: number;
  chapterTitle: string;
  cards: PreviewDocumentCard[];
  duplicates: number;
}

/** 按原目录顺序归组。同名章节不能合并，同一章内可同时有保留节与重复节。 */
export function importChapters(cards: readonly PreviewDocumentCard[], unique: ReadonlySet<PreviewDocumentCard>) {
  const byId = new Map<string, ImportChapter>();
  cards.forEach((card, i) => {
    const index = card.chapterIndex && card.chapterIndex > 0 ? card.chapterIndex : undefined;
    const key = card.chapterId?.trim() || (index ? `ch-${index}` : `sec-${i}`);
    let chapter = byId.get(key);
    if (!chapter) {
      const chapterIndex = index ?? i + 1;
      chapter = {
        key,
        chapterIndex,
        chapterTitle: card.chapterTitle?.trim() || card.sectionTitle?.trim() || `第 ${chapterIndex} 章`,
        cards: [],
        duplicates: 0,
      };
      byId.set(key, chapter);
    }
    chapter.cards.push(card);
    if (!unique.has(card)) chapter.duplicates++;
  });
  return [...byId.values()];
}

export function searchImportChapters(chapters: readonly ImportChapter[], query: string, onlyDuplicates: boolean) {
  const needle = query.normalize('NFKC').trim();
  if (!needle && !onlyDuplicates) return chapters;
  const number = /^\d+$/.test(needle) ? Number(needle) : undefined;
  const matches = localMatcher(needle);
  return chapters.filter(chapter => {
    if (onlyDuplicates && !chapter.duplicates) return false;
    if (number !== undefined) return chapter.chapterIndex === number;
    return !matches || matches(chapter.chapterTitle, String(chapter.chapterIndex));
  });
}

export function chapterDisposition(chapter: ImportChapter, skipDuplicates: boolean) {
  const count = chapter.cards.length;
  if (!chapter.duplicates) return count + ' 节';
  if (!skipDuplicates) return count + ' 节 · 重复 ' + chapter.duplicates;
  return chapter.duplicates === count ? '将跳过' : '保留 ' + (count - chapter.duplicates) + ' / ' + count + ' 节';
}
