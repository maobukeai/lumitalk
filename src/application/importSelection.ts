type Section = { contentHash: string; isDuplicate: boolean; duplicateOfIds: readonly string[] };
type Edition = { id: string; chapters: readonly { cards: readonly { id: string }[] }[] };

/** 只有同一本书逐节、同序完全匹配时，才默认打开已有版本。 */
export function matchingEdition<T extends Edition>(
  cards: readonly Section[], books: readonly T[], hidden: ReadonlySet<string>
): T | undefined {
  if (!cards.length || !cards.every(card => card.isDuplicate)) return;
  // 同文小节共享一份命中列表。长列表只构造一次索引，单一命中仍直接比较。
  const byIds = new Map<readonly string[], Set<string>>();
  return books.find(book => {
    if (hidden.has(book.id)) return false;
    let position = 0;
    for (const chapter of book.chapters) {
      for (const section of chapter.cards) {
        const ids = cards[position]?.duplicateOfIds;
        if (!ids) return false;
        if (ids.length < 16) {
          if (!ids.includes(section.id)) return false;
        } else {
          let matches = byIds.get(ids);
          if (!matches) {
            matches = new Set(ids);
            byIds.set(ids, matches);
          }
          if (!matches.has(section.id)) return false;
        }
        position++;
      }
    }
    return position === cards.length;
  });
}

/** 预览数目和在线精炼授权以同一份有序清单为准。 */
export function selectImportSections<T extends Section>(cards: readonly T[], skip: boolean): T[] {
  if (!skip) return [...cards];
  const seen = new Set<string>();
  return cards.filter(card => {
    if (card.isDuplicate || seen.has(card.contentHash)) return false;
    seen.add(card.contentHash);
    return true;
  });
}
