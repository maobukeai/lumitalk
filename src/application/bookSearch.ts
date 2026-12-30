import {
  paragraphMatcher, paragraphPreview, readingTitleCandidates, sectionReadingContent, type ParagraphHit,
} from '../domain/readingText';

export type BookSearchScope = 'book' | 'section';

export interface BookSearchSection {
  card: Parameters<typeof sectionReadingContent>[0] & { id: string };
  chapter: { chapterId: string; chapterTitle: string; chapterIndex: number };
  globalIndex: number;
}

export interface BookSearchHitRef {
  cardId: string;
  index: number;
  offset: number;
}

export type BookSearchHit = ParagraphHit & BookSearchHitRef & { section: number; title: string };
export type BookSearchPage = { hits: BookSearchHit[]; more: boolean; query: string };
type Cancel = () => void;

export interface BookSearchSelection {
  hits: readonly BookSearchHitRef[];
  hitIndex: number;
  scope: BookSearchScope;
  complete?: (receive: (hits: readonly BookSearchHitRef[]) => void) => Cancel;
}

/** 一本长章可以被拆为多节。章名可以重复，按目录中的章节 ID 确定范围。 */
export function bookSearchSections(
  sections: readonly BookSearchSection[], scope: BookSearchScope, currentCardId?: string | null,
) {
  if (scope === 'book') return sections;
  const current = sections.find(section => section.card.id === currentCardId);
  if (!current) return [];
  return sections.filter(section => section.chapter.chapterId === current.chapter.chapterId);
}

export function nextBookHit(index: number, count: number, delta: -1 | 1, scanning: boolean) {
  if (count <= 1 || index < 0 || index >= count) return null;
  const target = index + delta;
  if (scanning && (target < 0 || target >= count)) return null;
  return (target + count) % count;
}

/** 同一次查找先生成有限的段落预览，选中结果后沿用当前位置，只补齐导航坐标。 */
export function createBookSearch(
  sections: readonly BookSearchSection[], bookTitle: string, term: string,
) {
  const query = term.trim();
  const match = paragraphMatcher(query);
  const hits: BookSearchHitRef[] = [];
  const previews: BookSearchHit[] = [];
  let position = 0;
  let paragraphs: readonly string[] | undefined;
  let index = 0;
  let generation = 0;

  function scan(limit: number, done: () => void): Cancel {
    const request = ++generation;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      if (generation !== request) return;
      const started = performance.now();
      while (query && position < sections.length && hits.length <= limit) {
        const { card, chapter, globalIndex } = sections[position]!;
        paragraphs ??= sectionReadingContent(
          card, readingTitleCandidates(bookTitle, card.title, chapter), false,
        ).searchParagraphs;
        if (index === paragraphs.length) {
          position++;
          paragraphs = undefined;
          index = 0;
        } else {
          const text = paragraphs[index]!;
          const offset = match(text);
          if (offset >= 0) {
            hits.push({ cardId: card.id, index, offset });
            if (Number.isFinite(limit)) previews.push({
              ...paragraphPreview(text, index, offset, query.length),
              cardId: card.id, section: globalIndex + 1, title: card.title || chapter.chapterTitle,
            });
          }
          index++;
        }
        if (performance.now() - started >= 6) {
          timer = setTimeout(step, 4);
          return;
        }
      }
      done();
    };
    timer = setTimeout(step, 0);
    return () => clearTimeout(timer);
  }

  function complete(receive: (locations: readonly BookSearchHitRef[]) => void) {
    previews.length = 0;
    return scan(Infinity, () => receive(hits));
  }

  return {
    page(limit: number, receive: (page: BookSearchPage) => void) {
      return scan(limit, () => receive({ hits: previews.slice(0, limit), more: hits.length > limit, query }));
    },
    select(page: BookSearchPage, hitIndex: number, scope: BookSearchScope): BookSearchSelection {
      // “加载更多”未完成时也能点选已有结果。暂存的下一条及未显示的部分会随 complete 一起交付。
      return { hits: hits.slice(0, page.hits.length), hitIndex, scope, complete: page.more ? complete : undefined };
    },
  };
}
