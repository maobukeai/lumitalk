import type { BookSourceBookItem, BookSourceCatalog, BookSourceCategory } from '../../domain/types';

export const HAODOO_CATALOG_URL =
  'https://raw.githubusercontent.com/haodoo/haodoo-classic/main/Haodoo_Catalog_Table.csv';

const HAODOO_ORIGIN = 'https://haodoo.net';
const NOVEL_CATEGORIES = new Map<string, string>([
  ['小說園地', 'fiction'],
  ['懸疑小說', 'mystery'],
  ['武俠小說', 'wuxia'],
  ['奇幻小說', 'fantasy'],
  ['言情小說', 'romance'],
  ['歷史煙雲', 'history'],
  ['世紀百強', 'classics'],
]);

export function isHaodooCatalogUrl(url: URL): boolean {
  return url.href === HAODOO_CATALOG_URL;
}

function* readCsvRecords(text: string): Generator<string[]> {
  let row: string[] = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === '"') {
      let end = index + 1;
      while (end < text.length) {
        end = text.indexOf('"', end);
        if (end < 0 || text[end + 1] !== '"') break;
        end += 2;
      }
      if (end < 0 || end === text.length) throw new Error('好讀目錄有未閉合的引號。');
      const separator = text[end + 1];
      if (separator !== undefined && !',\r\n'.includes(separator)) {
        throw new Error('好讀目錄的引號欄位格式不正確。');
      }
      row.push(text.slice(index + 1, end).replace(/""/g, '"'));
      index = end + 1;
    } else {
      const start = index;
      while (index < text.length && !',\r\n'.includes(text[index]!)) index += 1;
      row.push(text.slice(start, index));
    }

    const delimiter = text[index++];
    if (delimiter === ',') {
      if (index === text.length) row.push('');
    } else {
      if (row.some(Boolean)) yield row;
      row = [];
      if (delimiter === '\r' && text[index] === '\n') index += 1;
    }
  }
  if (row.some(Boolean)) yield row;
}

function cleanText(value: string | undefined, length: number): string {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  return text === '[NA]' ? '' : text.slice(0, length).trimEnd();
}

export function parseHaodooCatalog(text: string): BookSourceCatalog {
  const rows = readCsvRecords(text.replace(/^\uFEFF/, ''));
  const headers = rows.next().value as string[] | undefined;
  if (!headers) throw new Error('好讀目錄沒有刊目。');
  const columns = new Map(headers.map((column, index) => [column.trim(), index]));
  const required = ['book_code', 'book_title', 'category_name', 'book_type', 'bin_loc', 'file_epub'];
  if (required.some((column) => !columns.has(column))) throw new Error('好讀目錄欄位不完整。');

  const categories = new Map<string, BookSourceCategory>();
  const books: BookSourceBookItem[] = [];
  const seenIds = new Set<string>();
  for (const row of rows) {
    if (row.length !== headers.length || books.length >= 50_000) continue;
    const value = (column: string) => row[columns.get(column) ?? -1] ?? '';
    const code = value('book_code');
    const bin = value('bin_loc');
    const filename = value('file_epub');
    const title = cleanText(value('book_title'), 200).replace(/^(?:《(.+)》|【(.+)】)$/, '$1$2').trim();
    const category = value('category_name');
    const segment = NOVEL_CATEGORIES.get(category);
    if (!segment || !title || value('book_type') !== 'text' ||
        !/^[A-Za-z0-9_-]{1,40}$/.test(code) || !/^[A-Za-z0-9_-]{1,20}$/.test(bin) ||
        !/^[A-Za-z0-9_-]{1,60}\.epub$/i.test(filename) || seenIds.has(code)) continue;

    const categoryId = `haodoo-${segment}`;
    categories.set(categoryId, { id: categoryId, label: category, dimension: 'cognition' });
    seenIds.add(code);
    const cover = value('cover_image');
    books.push({
      id: `haodoo-${code}`,
      code,
      title,
      author: cleanText(value('author_name'), 160) || '佚名',
      categoryId,
      dimension: 'cognition',
      format: 'epub',
      path: `PDB/${bin}/${filename}`,
      sizeBytes: 0,
      downloadUrl: `${HAODOO_ORIGIN}/PDB/${bin}/${filename}`,
      ...(/^covers\/[A-Za-z0-9_-]{1,60}\.(?:jpe?g|png|webp|gif)$/i.test(cover)
        ? { coverUrl: `${HAODOO_ORIGIN}/${cover}` }
        : {}),
    });
  }
  if (!books.length) throw new Error('好讀目錄沒有可直接預覽的 EPUB 小說。');
  return {
    schemaVersion: 1,
    protocol: 'haodoo_csv',
    sourceName: '好讀繁體中文小說',
    updatedAt: new Date().toISOString(),
    basePath: `${HAODOO_ORIGIN}/`,
    categories: [...categories.values()],
    books,
    totalResults: books.length,
  };
}
