/** 本地目录和笔记查找。只比较文字，无正则语法，不记录输入。 */
export function localMatcher(query?: string) {
  const normalized = query?.normalize('NFKC').trim().toLowerCase();
  if (!normalized) return null;
  const terms = [...new Set(normalized.split(/\s+/u))];
  return (...fields: (string | null | undefined)[]) => {
    const text = fields.join('\n').normalize('NFKC').toLowerCase();
    return terms.every(term => text.includes(term));
  };
}

interface LibraryBook {
  id: string;
  title: string;
  chapters: readonly {
    chapterTitle: string;
    cards: readonly { id: string; title: string; sectionTitle?: string | null }[];
  }[];
}

interface SectionLabel {
  bookTitle: string;
  chapterTitle: string;
  sectionTitle: string;
}

/** 有书签或摘录的书才建立小节目次，避免每张书签重复扫描全部章节。 */
export function shelfSectionLookup(books: readonly LibraryBook[]) {
  const byBook = new Map(books.map(book => [book.id, book]));
  const indexes = new Map<string, Map<string, SectionLabel>>();
  return (bookId: string, cardId: string) => {
    const book = byBook.get(bookId);
    if (!book || !cardId) return undefined;
    let index = indexes.get(bookId);
    if (!index) {
      index = new Map();
      for (const chapter of book.chapters) {
        for (const card of chapter.cards) {
          index.set(card.id, {
            bookTitle: book.title,
            chapterTitle: chapter.chapterTitle,
            sectionTitle: card.sectionTitle?.trim() || card.title,
          });
        }
      }
      indexes.set(bookId, index);
    }
    return index.get(cardId);
  };
}

export function favoriteSourceName(source: 'voice' | 'advisor' | 'roleplay') {
  return source === 'voice' ? '语音对话' : source === 'advisor' ? '回复建议' : '文字对练';
}
