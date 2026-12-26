/** 目录对象更新（翻页、换源）即失效。WeakMap 不延长旧目录和封面的生命周期。 */
interface CatalogItem {
  id: string;
  title: string;
}

interface CatalogIndex {
  ids: Map<string, number[]>;
  titles: Map<string, number[]>;
}

const indexes = new WeakMap<readonly CatalogItem[], CatalogIndex>();

export function normalizeBookTitleForCoverMatch(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[《》「」『』【】[\]()（）\s·•—\-_:：,，.。!！?？]/g, '');
}

function add(map: Map<string, number[]>, key: string, position: number): void {
  if (!key) return;
  const matches = map.get(key);
  if (matches) matches.push(position);
  else map.set(key, [position]);
}

function indexOf(books: readonly CatalogItem[]): CatalogIndex {
  let index = indexes.get(books);
  if (index) return index;
  const ids = new Map<string, number[]>();
  const titles = new Map<string, number[]>();
  for (let i = 0; i < books.length; i++) {
    const book = books[i]!;
    add(ids, book.id, i);
    add(titles, normalizeBookTitleForCoverMatch(book.title), i);
  }
  index = { ids, titles };
  indexes.set(books, index);
  return index;
}

/** 保留原先逐行扫描的优先级。同名书的第一条没有封面时仍可继续尝试后一条。 */
export function matchingCatalogBooks<T extends CatalogItem>(
  books: readonly T[], sourceId: string, shelfId: string, normalizedTitle: string
): readonly T[] {
  const { ids, titles } = indexOf(books);
  const prefix = 'booksource:' + sourceId + ':';
  const direct = ids.get(shelfId);
  const imported = shelfId.startsWith(prefix) ? ids.get(shelfId.slice(prefix.length)) : undefined;
  const named = normalizedTitle ? titles.get(normalizedTitle) : undefined;
  if (!direct && !imported && !named) return [];
  const positions = new Set([...(direct ?? []), ...(imported ?? []), ...(named ?? [])]);
  return Array.from(positions).sort((a, b) => a - b).map((pos) => books[pos]!);
}
