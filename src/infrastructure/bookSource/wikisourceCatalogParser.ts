import { z } from 'zod';
import type { BookSourceCatalog } from '../../domain/types';

const CHINESE_WIKISOURCE_ORIGIN = 'https://zh.wikisource.org';
const WS_EXPORT_URL = 'https://ws-export.wmcloud.org/';
const MING_CATEGORY = { id: 'wikisource-ming', label: '明朝小说' };
const MING_ADULT_TITLES = new Set(['如意君傳', '宜春香質', '弁而釵', '浪史奇觀']);
const COMMONS_SCAN_THUMBNAILS = 'https://thumb.wikimedia.org/wikipedia/commons/thumb';
// Verified covers and opening pages from the corresponding books in Wikimedia Commons.
const MING_BOOK_SCANS = new Map<number, { title: string; directory: string; file: string; page: number }>([
  [172070, { title: '三國志後傳', directory: '0/0c', file: 'NCL-08621_01_新刻續編三國志後傳.pdf', page: 1 }],
  [108878, { title: '中山狼傳', directory: '1/17', file: 'NCL-15246-0046_中山狼傳.pdf', page: 1 }],
  [108737, { title: '二十四尊得道羅漢傳', directory: 'a/a4', file: 'CADAL02000658_二十四尊得道羅漢傳.djvu', page: 1 }],
  [108853, { title: '于少保萃忠傳', directory: '9/94', file: 'ZJLib-62836c23d8147868cc5326b9-1_鐫于少保萃忠傳十卷七十回_第1冊.pdf', page: 1 }],
  [108817, { title: '剪燈新話', directory: 'c/c1', file: 'NLC416-16jh004539-90756_剪燈新話_第1卷.pdf', page: 2 }],
  [108816, { title: '剪燈餘話', directory: '7/77', file: 'CADAL02000552_剪燈餘話.djvu', page: 1 }],
]);
const QUERY_KEYS = new Set([
  'action', 'list', 'cmtitle', 'cmlimit', 'cmnamespace', 'cmtype', 'format',
  'formatversion', 'origin', 'cmcontinue', 'continue',
]);

const categoryResponse = z.object({
  query: z.object({ categorymembers: z.array(z.unknown()).max(50) }),
  continue: z.object({ cmcontinue: z.string().min(1).max(320), continue: z.literal('-||') }).optional(),
});
const categoryPage = z.object({
  pageid: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  ns: z.literal(0),
  title: z.string().trim().min(1).max(200).regex(/[\u3400-\u9fff]/),
});

export function getChineseWikisourceCategory(url: URL) {
  if (url.origin !== CHINESE_WIKISOURCE_ORIGIN || url.pathname !== '/w/api.php') return null;
  const query = url.searchParams;
  if ([...query.keys()].some((key) => !QUERY_KEYS.has(key) || query.getAll(key).length !== 1)) return null;
  if (query.get('action') !== 'query' || query.get('list') !== 'categorymembers' ||
      query.get('cmnamespace') !== '0' || query.get('cmtype') !== 'page' ||
      query.get('format') !== 'json' || query.get('formatversion') !== '2' ||
      query.get('origin') !== '*') return null;
  const limit = Number(query.get('cmlimit'));
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) return null;
  return query.get('cmtitle') === 'Category:明朝小說' ? MING_CATEGORY : null;
}

export function parseChineseWikisourceCatalog(input: unknown, catalogUrl: URL): BookSourceCatalog {
  const category = getChineseWikisourceCategory(catalogUrl);
  const parsed = categoryResponse.safeParse(input);
  if (!category || !parsed.success) throw new Error('中文维基文库未返回可识别的小说目录。');

  const books: BookSourceCatalog['books'] = [];
  const seenIds = new Set<number>();
  for (const row of parsed.data.query.categorymembers) {
    const page = categoryPage.safeParse(row);
    if (!page.success || seenIds.has(page.data.pageid)) continue;
    const { pageid, title } = page.data;
    if (title.includes('/') || /[（(]消歧[義义][）)]$/.test(title) || MING_ADULT_TITLES.has(title)) continue;
    seenIds.add(pageid);
    const download = new URL(WS_EXPORT_URL);
    download.search = new URLSearchParams({ lang: 'zh', page: title, format: 'epub-3' }).toString();
    const scan = MING_BOOK_SCANS.get(pageid);
    const file = scan?.title === title ? encodeURIComponent(scan.file) : undefined;
    const coverUrl = file && scan
      ? `${COMMONS_SCAN_THUMBNAILS}/${scan.directory}/${file}/page${scan.page}-250px-${file}.jpg`
      : undefined;
    books.push({
      id: `wikisource-zh-${pageid}`,
      code: String(pageid),
      title,
      author: '',
      categoryId: category.id,
      dimension: 'cognition',
      format: 'epub',
      path: `wikisource-${pageid}.epub`,
      sizeBytes: 0,
      downloadUrl: download.toString(),
      ...(coverUrl ? { coverUrl } : {}),
    });
  }

  const continuation = parsed.data.continue;
  let nextPageUrl: string | undefined;
  if (continuation && continuation.cmcontinue !== catalogUrl.searchParams.get('cmcontinue')) {
    const next = new URL(catalogUrl);
    next.searchParams.set('cmcontinue', continuation.cmcontinue);
    next.searchParams.set('continue', continuation.continue);
    nextPageUrl = next.toString();
  }
  return {
    schemaVersion: 1,
    protocol: 'wikisource_zh_category',
    sourceName: `中文维基文库 · ${category.label}`,
    updatedAt: new Date().toISOString(),
    basePath: WS_EXPORT_URL,
    categories: [{ ...category, dimension: 'cognition' }],
    books,
    ...(nextPageUrl ? { nextPageUrl } : {}),
  };
}
