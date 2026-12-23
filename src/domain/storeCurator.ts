/**
 * 晴语（LumiTalk）书城 2.0 发现编排与筛选纯领域逻辑
 * 纯 TypeScript，严禁引入 React / React Native / SQLite / 网络实现。
 */

import { resolveSourceMediaKind } from '../content/curatedBookSources';
import { getKnownComicSourceMetadata, isMainlandComicProtocol, normalizeComicLanguageTag } from './comicSourceMetadata';
import type {
  BookSourceBookItem,
  BookSourceCatalog,
  BookSourceCategory,
  BookSourceConfig,
  BookSourceFormat,
  BookSourceMediaKind,
  BookSourceProtocol,
  ComicReadingHint,
} from './types';

export type StoreChannel = 'book' | 'comic';

const COMIC_PROTOCOLS = new Set<BookSourceProtocol>([
  'mangadex_v5',
  'peppercarrot_json',
  'comic_rss',
  'bh3_html',
  'manhuazhijia_html',
  'manhuaku_html',
  'manwa_html',
  'kxmanhua_html',
  'zaimanhua_api',
  'guazimanhua_html',
  'bzmanga_html',
  'kanman_api',
  'rehanman_html',
  'jjmhw_html',
  'hentaiclap_html',
  'woimh_html',
  'goda_html',
  'manhuauo_html',
  'wmh1234_html',
  'wmanhua_html',
  'wordpress_comic',
]);

export function isComicProtocol(
  protocol: BookSourceProtocol | undefined | null
): boolean {
  return protocol != null && COMIC_PROTOCOLS.has(protocol);
}

export function isComicBookFormat(format: BookSourceFormat): boolean {
  return format === 'comic' || format === 'cbz';
}

export function hasStoreBookCover(
  book: Pick<BookSourceBookItem, 'coverUrl' | 'coverPath'>
): boolean {
  return Boolean(book.coverUrl?.trim() || book.coverPath?.trim());
}

/**
 * 判定当前书源应归属「图书」还是「漫画」频道。
 */
export function resolveStoreChannelForSource(
  source: Pick<BookSourceConfig, 'mediaKind'> | null | undefined,
  catalog?: Pick<BookSourceCatalog, 'protocol' | 'books'> | null
): StoreChannel {
  if (resolveSourceMediaKind(source) === 'comic') {
    return 'comic';
  }
  if (isComicProtocol(catalog?.protocol)) {
    return 'comic';
  }
  const books = catalog?.books ?? [];
  if (books.length > 0) {
    let comicCount = 0;
    for (const book of books) {
      if (isComicBookFormat(book.format)) {
        comicCount += 1;
      }
    }
    if (comicCount > books.length / 2) {
      return 'comic';
    }
  }
  return 'book';
}

export type ComicModeLabel = '条漫' | '日漫 RTL' | '欧美 LTR' | '国漫' | '漫画';
export type ComicLanguageLabel = '简中' | '繁中' | '中文' | 'EN' | '日文' | null;

export interface ComicBadgeMeta {
  isComic: boolean;
  modeLabel: ComicModeLabel;
  languageLabel: ComicLanguageLabel;
  statusLabel: string;
  readingHint: ComicReadingHint | null;
}

function parseUrlSafely(raw: string | undefined): URL | null {
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function inferReadingHint(
  book: BookSourceBookItem,
  parsedDownloadUrl: URL | null
): ComicReadingHint | null {
  if (book.comicReadingHint) {
    return book.comicReadingHint;
  }
  const hintParam = parsedDownloadUrl?.searchParams.get('lumitalk_hint');
  if (
    hintParam === 'webtoon' ||
    hintParam === 'manga_rtl' ||
    hintParam === 'comic_ltr'
  ) {
    return hintParam;
  }
  const cat = book.categoryId.toLowerCase();
  if (cat.includes('manga-ja') || cat.includes('rtl')) {
    return 'manga_rtl';
  }
  if (
    cat.includes('manhwa') ||
    cat.includes('manhua') ||
    cat.includes('webtoon') ||
    cat.includes('rss-comic')
  ) {
    return 'webtoon';
  }
  return null;
}

function inferComicModeLabel(hint: ComicReadingHint | null): ComicModeLabel {
  switch (hint) {
    case 'webtoon':
      return '条漫';
    case 'manga_rtl':
      return '日漫 RTL';
    case 'comic_ltr':
      return '欧美 LTR';
    default:
      return '漫画';
  }
}

function inferComicLanguageLabel(
  book: BookSourceBookItem,
  catalog: Pick<BookSourceCatalog, 'protocol' | 'sourceName'> | null | undefined,
  parsedDownloadUrl: URL | null
): ComicLanguageLabel {
  const documentedLanguage = normalizeComicLanguageTag(book.comicLanguageTag) ??
    getKnownComicSourceMetadata(parsedDownloadUrl)?.languageTag;
  if (documentedLanguage) {
    const [language, ...subtags] = documentedLanguage.split('-');
    if (language === 'zh') {
      if (subtags.includes('hans')) return '简中';
      if (subtags.includes('hant')) return '繁中';
      if (subtags.includes('cn') || subtags.includes('sg')) return '简中';
      if (subtags.includes('tw') || subtags.includes('hk') || subtags.includes('mo')) return '繁中';
      return '中文';
    }
    if (language === 'ja') return '日文';
    if (language === 'en') return 'EN';
    return null;
  }

  if (catalog?.protocol === 'comic_rss' || parsedDownloadUrl?.searchParams.has('lumitalk_rss_mode') ||
      parsedDownloadUrl?.searchParams.has('lumitalk_rss_idx')) return null;

  if (parsedDownloadUrl) {
    const langs = [
      ...parsedDownloadUrl.searchParams.getAll('translatedLanguage[]'),
      ...parsedDownloadUrl.searchParams.getAll('availableTranslatedLanguage[]'),
    ].map((l) => l.toLowerCase());

    if (langs.some((l) => l === 'zh' || l === 'zh-cn' || l === 'cn')) {
      return '简中';
    }
    if (langs.some((l) => l === 'zh-hk' || l === 'zh-tw')) {
      return '繁中';
    }
    if (langs.some((l) => l === 'ja' || l === 'jp')) {
      return '日文';
    }
    if (langs.some((l) => l === 'en' || l.startsWith('en-'))) {
      return 'EN';
    }
  }

  const combined = `${book.title} ${book.description ?? ''} ${catalog?.sourceName ?? ''}`;

  if (/\(ZH[-_](?:HK|TW)\)|繁中|繁体|繁體/i.test(combined)) {
    return '繁中';
  }
  if (
    /\(ZH(?:-CN)?\)|简中|简体|中文全彩|官方简体中文|原创国漫|汉化|国漫/i.test(
      combined
    ) ||
    book.categoryId === 'comic-manhua-zh'
  ) {
    return '简中';
  }
  if (/\(JA\)|日文|日本語/i.test(combined)) {
    return '日文';
  }
  if (/\(EN\)|英文|English/i.test(combined)) {
    return 'EN';
  }

  return null;
}

/**
 * 提取漫画海报角标与阅读模式元数据。
 */
export function extractComicBadgeMeta(
  book: BookSourceBookItem,
  catalog?: Pick<BookSourceCatalog, 'protocol' | 'sourceName'> | null
): ComicBadgeMeta {
  const isComic =
    isComicBookFormat(book.format) || isComicProtocol(catalog?.protocol);
  const parsedUrl = parseUrlSafely(book.downloadUrl);
  const readingHint = inferReadingHint(book, parsedUrl);
  const mainland = isMainlandComicProtocol(catalog?.protocol);
  const confirmedMainland = catalog?.protocol === 'bh3_html' ||
    (catalog?.protocol === 'manhuazhijia_html' && normalizeComicLanguageTag(book.comicLanguageTag) === 'zh-cn');
  const modeLabel = confirmedMainland ? '国漫' : inferComicModeLabel(readingHint);
  const languageLabel = inferComicLanguageLabel(book, catalog, parsedUrl);

  let statusLabel: string;
  if (book.format === 'cbz') {
    statusLabel =
      book.chapterCount && book.chapterCount > 1
        ? `CBZ · 全 ${book.chapterCount} 话`
        : 'CBZ 单卷';
  } else if (book.chapterCount && book.chapterCount > 1) {
    statusLabel = `全 ${book.chapterCount} 话`;
  } else if (
    book.chapterCount === 1 &&
    catalog?.protocol === 'peppercarrot_json'
  ) {
    statusLabel = '单话全彩';
  } else if (book.chapterCount === 1 && catalog?.protocol === 'comic_rss') {
    statusLabel = '单篇短漫';
  } else if (book.chapterCount === 1 && catalog?.protocol === 'wordpress_comic') {
    statusLabel = '完整图集';
  } else if (mainland) {
    statusLabel = '可选话';
  } else {
    statusLabel = '在线连载';
  }

  return {
    isComic,
    modeLabel,
    languageLabel,
    statusLabel,
    readingHint,
  };
}

function scoreHeroCandidate(
  book: BookSourceBookItem,
  isComic: boolean,
  index: number
): number {
  let score = 0;
  if (hasStoreBookCover(book)) score += 100;
  const descLen = book.description?.trim().length ?? 0;
  score += Math.min(descLen, 200) / 4;
  if (descLen >= 30) score += 15;
  if (book.parseStatus === 'drm' || book.parseStatus === 'failed') {
    score -= 20;
  } else if (book.parseStatus === 'ok') {
    score += 6;
  }
  if (isComic) {
    if ((book.chapterCount ?? 0) > 1) score += 20;
    if (book.comicReadingHint) score += 10;
  } else {
    if ((book.chapterCount ?? 0) > 0) score += 10;
    if (book.year && book.year >= 2015) score += 8;
  }
  // 轻微保留原始目录靠前排序权重
  score += Math.max(0, 12 - index * 0.25);
  return score;
}

/**
 * 精选最多 5 条轮播 Hero 推荐项，优先真实封面、丰富简介，并尽量覆盖不同分类与作者。
 */
export function pickStoreHeroItems(
  books: readonly BookSourceBookItem[],
  options: { count?: number; isComic: boolean }
): BookSourceBookItem[] {
  const targetCount = Math.max(0, Math.min(options.count ?? 5, 5));
  if (books.length === 0 || targetCount === 0) {
    return [];
  }

  const ranked = books
    .map((book, index) => ({
      book,
      index,
      score: scoreHeroCandidate(book, options.isComic, index),
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const selected: BookSourceBookItem[] = [];
  const selectedIds = new Set<string>();
  const usedCategories = new Set<string>();
  const usedAuthors = new Set<string>();

  // 第一轮：优先不同分类且不同作者
  for (const entry of ranked) {
    if (selected.length >= targetCount) break;
    if (selectedIds.has(entry.book.id)) continue;
    const authorKey = entry.book.author.trim().toLowerCase();
    if (
      usedCategories.has(entry.book.categoryId) ||
      (authorKey && usedAuthors.has(authorKey))
    ) {
      continue;
    }
    selected.push(entry.book);
    selectedIds.add(entry.book.id);
    usedCategories.add(entry.book.categoryId);
    if (authorKey) usedAuthors.add(authorKey);
  }

  // 第二轮：放宽作者限制，补齐不同分类
  for (const entry of ranked) {
    if (selected.length >= targetCount) break;
    if (selectedIds.has(entry.book.id)) continue;
    if (usedCategories.has(entry.book.categoryId)) continue;
    selected.push(entry.book);
    selectedIds.add(entry.book.id);
    usedCategories.add(entry.book.categoryId);
  }

  // 第三轮：按得分补齐数量
  for (const entry of ranked) {
    if (selected.length >= targetCount) break;
    if (selectedIds.has(entry.book.id)) continue;
    selected.push(entry.book);
    selectedIds.add(entry.book.id);
  }

  return selected;
}

export interface StoreShelf {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  books: BookSourceBookItem[];
}

const SHELF_MAX_ITEMS = 12;

function prioritizeWithCover(
  items: readonly BookSourceBookItem[],
  maxItems = SHELF_MAX_ITEMS
): BookSourceBookItem[] {
  return items
    .map((book, idx) => ({
      book,
      idx,
      weight:
        (hasStoreBookCover(book) ? 10 : 0) +
        ((book.description?.trim().length ?? 0) >= 24 ? 4 : 0) +
        ((book.chapterCount ?? 0) > 1 ? 2 : 0),
    }))
    .sort((a, b) => b.weight - a.weight || a.idx - b.idx)
    .slice(0, maxItems)
    .map((entry) => entry.book);
}

/**
 * 构建 2–4 个按频道主题定制的横向书架/漫架。
 */
export function buildStoreShelves(
  books: readonly BookSourceBookItem[],
  categories: readonly BookSourceCategory[],
  options: {
    isComic: boolean;
    catalog?: BookSourceCatalog | null;
    excludeIds?: ReadonlySet<string>;
  }
): StoreShelf[] {
  if (books.length === 0) {
    return [];
  }

  const filteredPool =
    options.excludeIds && options.excludeIds.size > 0
      ? books.filter((b) => !options.excludeIds!.has(b.id))
      : [...books];
  const pool = filteredPool.length >= Math.min(2, books.length) ? filteredPool : [...books];

  const catLabelMap = new Map<string, string>();
  for (const cat of categories) {
    catLabelMap.set(cat.id, cat.label);
  }

  const getBookText = (b: BookSourceBookItem) =>
    `${catLabelMap.get(b.categoryId) ?? ''} ${b.title} ${b.description ?? ''}`;

  const shelves: StoreShelf[] = [];
  const usedInShelf = new Set<string>();

  const tryAddShelf = (
    spec: {
      id: string;
      title: string;
      subtitle: string;
      badge?: string;
      predicate: (book: BookSourceBookItem) => boolean;
      sortFn?: (a: BookSourceBookItem, b: BookSourceBookItem) => number;
    },
    allowReuse = false
  ) => {
    if (shelves.length >= 4) return;
    const rawMatches = pool.filter(spec.predicate);
    const preferred = allowReuse
      ? rawMatches
      : rawMatches.filter((b) => !usedInShelf.has(b.id));
    const chosenSource =
      preferred.length >= 2 || rawMatches.length < 2 ? preferred : rawMatches;
    if (chosenSource.length === 0) return;
    if (shelves.length >= 2 && chosenSource.length < 2) return;

    const ordered = spec.sortFn
      ? [...chosenSource].sort(spec.sortFn)
      : prioritizeWithCover(chosenSource);
    const finalBooks = ordered.slice(0, SHELF_MAX_ITEMS);
    if (finalBooks.length === 0) return;

    for (const b of finalBooks) {
      usedInShelf.add(b.id);
    }
    shelves.push({
      id: spec.id,
      title: spec.title,
      subtitle: spec.subtitle,
      ...(spec.badge ? { badge: spec.badge } : {}),
      books: finalBooks,
    });
  };

  if (options.isComic) {
    const protocol = options.catalog?.protocol;
    tryAddShelf({
      id: 'comic-webtoon',
      title: '条漫竖滑专场',
      subtitle: '当前漫源的竖屏条漫',
      badge: '条漫',
      predicate: (b) => {
        const meta = extractComicBadgeMeta(b, options.catalog);
        return (
          meta.readingHint === 'webtoon' ||
          /条漫|国漫|韩漫|manhwa|manhua/i.test(getBookText(b))
        );
      },
    });
    tryAddShelf({
      id: 'comic-manga-rtl',
      title: '日漫经典',
      subtitle: '支持右→左翻页与双页跨页阅览',
      badge: 'RTL',
      predicate: (b) => {
        const meta = extractComicBadgeMeta(b, options.catalog);
        return (
          meta.readingHint === 'manga_rtl' ||
          /日漫|日本|manga/i.test(getBookText(b))
        );
      },
    });
    tryAddShelf({
      id: 'comic-fullcolor-geek',
      title: '全彩与极客四格',
      subtitle: '开源全彩故事与轻松解压短漫合集',
      badge: '全彩',
      predicate: (b) => {
        const meta = extractComicBadgeMeta(b, options.catalog);
        return (
          protocol === 'peppercarrot_json' ||
          protocol === 'comic_rss' ||
          meta.readingHint === 'comic_ltr' ||
          /全彩|典藏|四格|短漫|极客|CC-BY/i.test(getBookText(b))
        );
      },
    });
    tryAddShelf({
      id: 'comic-serial-popular',
      title: '人气连载',
      subtitle: '高关注与多章节合集，点开即追',
      badge: '连载',
      predicate: (b) =>
        (b.chapterCount ?? 0) > 1 ||
        hasStoreBookCover(b) ||
        !usedInShelf.has(b.id),
    });

    // 若单一漫画源仅命中 1 个专题，则按分类或拆分补足至少 2 个漫架
    if (shelves.length < 2 && pool.length >= 2) {
      for (const cat of categories) {
        if (shelves.length >= 4) break;
        const shelfId = `comic-cat-${cat.id}`;
        if (shelves.some((s) => s.id === shelfId)) continue;
        tryAddShelf({
          id: shelfId,
          title: cat.label,
          subtitle: `来自「${cat.label}」分类的精选漫画`,
          predicate: (b) => b.categoryId === cat.id,
        });
      }
    }
    if (shelves.length < 2 && pool.length >= 2) {
      const remaining = pool.filter((b) => !usedInShelf.has(b.id));
      if (remaining.length >= 1) {
        shelves.push({
          id: 'comic-more-picks',
          title: '更多精选漫画',
          subtitle: '继续探索更多画风与题材',
          badge: '发现',
          books: prioritizeWithCover(remaining),
        });
      }
    }
  } else {
    tryAddShelf({
      id: 'book-editorial-picks',
      title: '口碑精读',
      subtitle: '封面精致、简介详实的优质好书',
      badge: '精选',
      predicate: (b) =>
        hasStoreBookCover(b) &&
        (b.description?.trim().length ?? 0) >= 16 &&
        b.parseStatus !== 'drm' &&
        b.parseStatus !== 'failed',
    });
    tryAddShelf({
      id: 'book-fiction-lightnovel',
      title: '轻小说与小说',
      subtitle: '故事沉浸、口碑出众的必读佳作',
      badge: '小说',
      predicate: (b) =>
        /小说|轻小说|文学|故事|奇幻|动画|番剧|novel|fiction/i.test(
          getBookText(b)
        ) ||
        b.dimension === 'charm' ||
        b.dimension === 'sunshine',
    });
    tryAddShelf({
      id: 'book-academic-cognition',
      title: '学术前沿',
      subtitle: '社科、科技、心理与沟通表达进阶',
      badge: '认知',
      predicate: (b) =>
        /学术|科学|心理|认知|哲学|技术|历史|研究|论文|沟通|表达|共情|academic|science/i.test(
          getBookText(b)
        ) ||
        b.dimension === 'cognition' ||
        b.dimension === 'expression' ||
        b.dimension === 'empathy',
    });
    tryAddShelf({
      id: 'book-new-arrivals',
      title: '新晋推荐',
      subtitle: '近期出版与书源新收录速递',
      badge: '上新',
      predicate: () => true,
      sortFn: (a, b) => {
        const coverDiff =
          Number(hasStoreBookCover(b)) - Number(hasStoreBookCover(a));
        if (coverDiff !== 0) return coverDiff;
        const yearA = a.year ?? -1;
        const yearB = b.year ?? -1;
        if (yearB !== yearA) return yearB - yearA;
        return (
          (b.description?.trim().length ?? 0) -
          (a.description?.trim().length ?? 0)
        );
      },
    });

    if (shelves.length < 2 && pool.length >= 2) {
      for (const cat of categories) {
        if (shelves.length >= 4) break;
        tryAddShelf({
          id: `book-cat-${cat.id}`,
          title: cat.label,
          subtitle: `「${cat.label}」专题书单`,
          predicate: (b) => b.categoryId === cat.id,
        });
      }
    }
    if (shelves.length < 2 && pool.length >= 2) {
      const remaining = pool.filter((b) => !usedInShelf.has(b.id));
      if (remaining.length >= 1) {
        shelves.push({
          id: 'book-more-picks',
          title: '更多好书',
          subtitle: '书库精选延伸阅读',
          books: prioritizeWithCover(remaining),
        });
      }
    }
  }

  return shelves.slice(0, 4);
}

export interface StoreRankingEntry {
  rank: number;
  book: BookSourceBookItem;
  badgeText: string;
  subtitle: string;
}

/**
 * 构建 TOP 9 紧凑榜单（兼顾封面完整度、简介质量、章节数与原始榜单顺序）。
 */
export function buildStoreRankings(
  books: readonly BookSourceBookItem[],
  categories: readonly BookSourceCategory[],
  options: { isComic: boolean; limit?: number }
): StoreRankingEntry[] {
  const limit = Math.max(0, options.limit ?? 9);
  if (books.length === 0 || limit === 0) {
    return [];
  }

  const catLabelMap = new Map<string, string>();
  for (const cat of categories) {
    catLabelMap.set(cat.id, cat.label);
  }

  const ranked = books
    .map((book, index) => {
      let score = Math.max(0, 24 - index * 0.5);
      if (hasStoreBookCover(book)) score += 60;
      const descLen = book.description?.trim().length ?? 0;
      score += Math.min(descLen, 120) / 4;
      if ((book.chapterCount ?? 0) > 1) score += 20;
      else if (book.chapterCount === 1) score += 8;
      if (book.year && book.year >= 2020) score += 10;
      else if (book.year && book.year >= 2010) score += 5;
      if (book.parseStatus === 'ok') score += 5;
      if (book.parseStatus === 'drm' || book.parseStatus === 'failed') {
        score -= 20;
      }
      return { book, index, score };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit);

  return ranked.map(({ book }, idx) => {
    let badgeText: string;
    if (options.isComic) {
      const meta = extractComicBadgeMeta(book);
      if (book.chapterCount && book.chapterCount > 1) {
        badgeText = `全${book.chapterCount}话`;
      } else if (meta.languageLabel) {
        badgeText = `${meta.modeLabel}·${meta.languageLabel}`;
      } else {
        badgeText = meta.modeLabel;
      }
    } else {
      badgeText =
        book.chapterCount && book.chapterCount > 1
          ? `${book.chapterCount}章`
          : book.format.toUpperCase();
    }

    const subtitle =
      book.author.trim() ||
      catLabelMap.get(book.categoryId) ||
      (options.isComic ? '精选漫画' : '精选书目');

    return {
      rank: idx + 1,
      book,
      badgeText,
      subtitle,
    };
  });
}

export type StoreShelfStatusFilter = 'all' | 'unshelved' | 'shelved';
export type StoreSortBy = 'default' | 'title' | 'size' | 'chapters' | 'year';

export interface StoreFilterState {
  status: StoreShelfStatusFilter;
  format: 'all' | BookSourceFormat;
  comicHint: 'all' | ComicReadingHint;
  hasCoverOnly: boolean;
  sortBy: StoreSortBy;
}

export const DEFAULT_STORE_FILTER_STATE: StoreFilterState = {
  status: 'all',
  format: 'all',
  comicHint: 'all',
  hasCoverOnly: false,
  sortBy: 'default',
};

/**
 * 按入架状态、格式、漫画阅读模式、封面筛选与排序规则处理列表（纯函数，不修改原数组）。
 */
export function filterAndSortStoreBooks(
  books: readonly BookSourceBookItem[],
  filter: StoreFilterState,
  importedBookIds: ReadonlySet<string>
): BookSourceBookItem[] {
  const result = books.filter((book) => {
    if (filter.status === 'shelved' && !importedBookIds.has(book.id)) {
      return false;
    }
    if (filter.status === 'unshelved' && importedBookIds.has(book.id)) {
      return false;
    }
    if (filter.format !== 'all' && book.format !== filter.format) {
      return false;
    }
    if (filter.comicHint !== 'all') {
      const hint = extractComicBadgeMeta(book).readingHint;
      if (hint !== filter.comicHint) {
        return false;
      }
    }
    if (filter.hasCoverOnly && !hasStoreBookCover(book)) {
      return false;
    }
    return true;
  });

  if (filter.sortBy === 'default') {
    return result;
  }

  return [...result].sort((a, b) => {
    switch (filter.sortBy) {
      case 'title':
        return a.title.localeCompare(b.title, 'zh-Hans-CN');
      case 'size':
        return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      case 'chapters':
        return (b.chapterCount || 0) - (a.chapterCount || 0);
      case 'year': {
        const ya = a.year ?? -Infinity;
        const yb = b.year ?? -Infinity;
        if (ya === yb) return 0;
        return yb - ya;
      }
      default:
        return 0;
    }
  });
}

export interface CrossSourceSearchGroup {
  sourceId: string;
  sourceName: string;
  mediaKind: BookSourceMediaKind;
  items: readonly BookSourceBookItem[];
}

export interface MergedCrossSourceGroup {
  sourceId: string;
  sourceName: string;
  mediaKind: BookSourceMediaKind;
  items: BookSourceBookItem[];
}

function richnessScore(book: BookSourceBookItem): number {
  return (
    (hasStoreBookCover(book) ? 10 : 0) +
    ((book.description?.trim().length ?? 0) > 0 ? 5 : 0) +
    ((book.chapterCount ?? 0) > 0 ? 3 : 0) +
    (book.downloadUrl ? 2 : 0)
  );
}

function buildBookDedupeKeys(book: BookSourceBookItem): string[] {
  const keys = [`id:${book.id.trim().toLowerCase()}`];
  const loc = (book.downloadUrl || book.path || '').trim().toLowerCase();
  if (loc) {
    keys.push(`loc:${loc}`);
  }
  const titleKey = book.title.trim().toLowerCase().replace(/\s+/g, '');
  const authorKey = book.author.trim().toLowerCase().replace(/\s+/g, '');
  if (titleKey) {
    keys.push(`ta:${titleKey}|${authorKey}`);
  }
  return keys;
}

/**
 * 合并多源（及同源本地+远程）搜索结果并按来源分组去重，重复条目自动保留元数据更完整的一份。
 */
export function mergeCrossSourceSearchResults(
  groups: readonly CrossSourceSearchGroup[]
): MergedCrossSourceGroup[] {
  const merged = new Map<
    string,
    {
      sourceId: string;
      sourceName: string;
      mediaKind: BookSourceMediaKind;
      items: BookSourceBookItem[];
      keyToIndex: Map<string, number>;
    }
  >();

  for (const group of groups) {
    if (!group || !group.sourceId || group.items.length === 0) {
      continue;
    }
    let target = merged.get(group.sourceId);
    if (!target) {
      target = {
        sourceId: group.sourceId,
        sourceName: group.sourceName.trim() || group.sourceId,
        mediaKind: group.mediaKind,
        items: [],
        keyToIndex: new Map<string, number>(),
      };
      merged.set(group.sourceId, target);
    } else if (group.sourceName.trim() && !target.sourceName) {
      target.sourceName = group.sourceName.trim();
    }

    for (const item of group.items) {
      const keys = buildBookDedupeKeys(item);
      let existingIdx: number | undefined;
      for (const k of keys) {
        const hit = target.keyToIndex.get(k);
        if (hit !== undefined) {
          existingIdx = hit;
          break;
        }
      }

      if (existingIdx === undefined) {
        const newIdx = target.items.length;
        target.items.push(item);
        for (const k of keys) {
          target.keyToIndex.set(k, newIdx);
        }
      } else {
        const current = target.items[existingIdx]!;
        if (richnessScore(item) > richnessScore(current)) {
          target.items[existingIdx] = item;
        }
        for (const k of keys) {
          target.keyToIndex.set(k, existingIdx);
        }
      }
    }
  }

  return Array.from(merged.values()).map(
    ({ sourceId, sourceName, mediaKind, items }) => ({
      sourceId,
      sourceName,
      mediaKind,
      items,
    })
  );
}
