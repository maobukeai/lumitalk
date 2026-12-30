import { isBoilerplateContentCard } from './bookMatter';
/**
 * 晴语（LumiTalk）v3.0 成长图书馆纯领域引擎
 *
 * 纯 TypeScript，零外部框架、本地存储、网络或系统时钟副作用。
 * 职责：
 * 1. 定义 6 大精选专题映射（与 6 维能力体系一一对应）；
 * 2. 将知识卡列表聚合为「书架 -> 真实章节 -> 知识点」四层读模型（长章节拆卡保持同章归并）；
 * 3. 解析「继续学习」优先入口、专题筛选与图书馆顶部统计指标。
 */

import { createReviewDueCheck } from './knowledgeEngine';
import type {
  BookCatalogChapterMeta,
  BookCatalogMeta,
  BookCategory,
  BookChapterSummary,
  BookShelfItem,
  ContinueLearningState,
  Dimension,
  IsoUtcString,
  KnowledgeItem,
  LibraryStats,
  LibraryTopicMeta,
  LocalDateString,
} from './types';

// ---------------------------------------------------------------------------
// 1. 6 大精选专题配置与常量
// ---------------------------------------------------------------------------

export const LOOSE_NOTES_BOOK_ID = 'book-user-loose-notes';
export const BUILTIN_ESSENTIALS_BOOK_ID = 'book-builtin-essentials';

export const LIBRARY_TOPICS: readonly LibraryTopicMeta[] = [
  {
    key: 'empathy',
    label: '高情商沟通',
    shortLabel: '高情商',
    description: '倾听共情、化解防御、建立安全且有边界的对话',
    coverColor: '#C85A28',
    coverAccent: '#FCE8D5',
  },
  {
    key: 'expression',
    label: '口才表达',
    shortLabel: '表达',
    description: '结论先行、结构清晰、即兴发言与节奏留白',
    coverColor: '#2A6F68',
    coverAccent: '#DCF1EE',
  },
  {
    key: 'cognition',
    label: '心理学',
    shortLabel: '心理',
    description: '识破直觉偏误、事实与情绪分离、深度认知觉醒',
    coverColor: '#4A5D7E',
    coverAccent: '#E2E9F5',
  },
  {
    key: 'sunshine',
    label: '阳光与自信',
    shortLabel: '自信',
    description: '课题分离、卸下焦虑包袱、稳定松弛的内在力量',
    coverColor: '#D47A2A',
    coverAccent: '#FDF0DC',
  },
  {
    key: 'charm',
    label: '社交魅力',
    shortLabel: '魅力',
    description: '自然破冰、真诚赞美、高情商谈话与松弛吸引',
    coverColor: '#B84B59',
    coverAccent: '#FAE1E4',
  },
  {
    key: 'care',
    label: '亲密关系',
    shortLabel: '亲密',
    description: '深度连接、情绪修补、读懂爱语与长久滋养关系',
    coverColor: '#6D7F53',
    coverAccent: '#E7EFE0',
  },
] as const;

export const LIBRARY_TOPIC_LABELS: Readonly<Record<BookCategory, string>> = {
  empathy: '高情商沟通',
  expression: '口才表达',
  cognition: '心理学',
  sunshine: '阳光与自信',
  charm: '社交魅力',
  care: '亲密关系',
};

export const LIBRARY_TOPIC_MAP: Readonly<Record<BookCategory, LibraryTopicMeta>> =
  {
    empathy: LIBRARY_TOPICS[0]!,
    expression: LIBRARY_TOPICS[1]!,
    cognition: LIBRARY_TOPICS[2]!,
    sunshine: LIBRARY_TOPICS[3]!,
    charm: LIBRARY_TOPICS[4]!,
    care: LIBRARY_TOPICS[5]!,
  };

export const BOOK_SOURCE_CATEGORY_LABELS: Readonly<Record<string, string>> = {
  '01-expression': '口才表达',
  '02-empathy': '高情商沟通',
  '03-psychology': '心理学',
  '04-cognition': '认知思维',
  '05-charm': '社交魅力',
  '06-care': '亲密关系',
  '07-growth': '个人成长',
  '08-investing': '投资理财',
};

export function resolveBookCategoryLabel(
  categoryId: string | null | undefined,
  explicitCategoryLabel: string | null | undefined,
  dimension: Dimension
): string {
  const trimmedLabel = explicitCategoryLabel?.trim() ?? '';
  if (trimmedLabel.length > 0) {
    return trimmedLabel;
  }
  const cleanCategoryId = categoryId?.trim().toLowerCase() ?? '';
  if (cleanCategoryId && BOOK_SOURCE_CATEGORY_LABELS[cleanCategoryId]) {
    return BOOK_SOURCE_CATEGORY_LABELS[cleanCategoryId]!;
  }
  return LIBRARY_TOPIC_LABELS[dimension];
}

export function getLibraryTopicLabel(dimension: Dimension): string {
  return LIBRARY_TOPIC_LABELS[dimension];
}

// ---------------------------------------------------------------------------
// 2. 内部纯辅助函数（章节标题归一、排序与进度计算）
// ---------------------------------------------------------------------------

const SPLIT_SUFFIX_REGEX =
  /(?:\s*[（(]\s*(?:\d+\s*\/\s*\d+|[上中下])\s*[）)]|\s*[·・\-]\s*第\s*\d+\s*\/\s*\d+\s*节)\s*$/;

function stripSplitSuffix(title: string): string {
  const trimmed = title.trim();
  const stripped = trimmed.replace(SPLIT_SUFFIX_REGEX, '').trim();
  return stripped.length > 0 ? stripped : trimmed;
}

function cleanSourceLabelAsBookTitle(sourceLabel: string): string {
  const cleaned = sourceLabel
    .trim()
    .replace(/^(?:内置精华|我的笔记|导入文档|我的导入|导入图书|电子书)\s*[·・:\-]\s*/, '')
    .trim();
  return cleaned.length > 0 ? cleaned : sourceLabel.trim();
}

export type BookPrivacyScope = 'public' | 'partial_local' | 'all_local';

export interface BookPrivacyScopeResult {
  scope: BookPrivacyScope;
  localOnlyCount: number;
  totalCount: number;
}

export interface BookReadingProgressEntry {
  cardId?: string | null;
  completedCardIds?: readonly string[];
}

export type BookReadingProgressMap = Record<string, BookReadingProgressEntry>;

export interface EnhancedBookChapterSummary extends BookChapterSummary {
  /** 严格仅统计 mastery === 'mastered' 的答题掌握百分比（防虚高） */
  masteryPercent: number;
  /** 基于 readingProgressMap 统计的本章已读节数 */
  readCardsCount: number;
  /** 基于 readingProgressMap 统计的本章阅读进度百分比（防虚高） */
  readProgressPercent: number;
}

export interface BookCatalogMetaWithCategory extends BookCatalogMeta {
  /** 可选原始书源/目录分类 ID（如 '08-investing'、'04-cognition'） */
  readonly categoryId?: string | null;
}

export interface EnhancedBookShelfItem extends BookShelfItem {
  /** Artwork to show when the user removes their personal thumbnail. */
  sourceCoverUri?: string | null;
  /** 原始书源/目录分类 ID（如 '08-investing'、'04-cognition'），防止回退为宽泛维度名 */
  categoryId?: string;
  chapters: EnhancedBookChapterSummary[];
  /** 权限分级：public（全部公开）/ partial_local（部分私有）/ all_local（全书私有） */
  privacyScope: BookPrivacyScope;
  /** 本书标记为 localOnly 的卡片数 */
  localOnlyCount: number;
  /** 严格仅统计 mastery === 'mastered' 的答题掌握度百分比 */
  masteryPercent: number;
  /** 基于 readingProgressMap 统计的已读节数 */
  readCardsCount: number;
  /** 基于 readingProgressMap 统计的阅读进度百分比 */
  readProgressPercent: number;
  /** 续读目标章节（优先续读 readingProgressMap[bookId].cardId，与练习卡拆分） */
  readingContinueChapter: EnhancedBookChapterSummary | null;
  /** 续读目标卡（优先续读 readingProgressMap[bookId].cardId，与练习卡拆分） */
  readingContinueCard: KnowledgeItem | null;
  /** 下一张待学/待复习练习卡所在章节（自动跳过版权页/目录页等前置节） */
  practiceChapter: EnhancedBookChapterSummary | null;
  /** 下一张待学/待复习练习卡（自动跳过版权页/目录页等前置节） */
  practiceCard: KnowledgeItem | null;
}

const FRONT_MATTER_EXACT_TITLES = new Set([
  '版权信息',
  '版权页',
  '版权声明',
  '版权',
  '目录',
  '总目录',
  '简目',
  '详细目录',
  '扉页',
  '封面',
  '封底',
  '书名页',
  '内容简介',
  '内容提要',
  '图书在版编目',
  'cip数据',
  'cip',
  '出版说明',
  '编者按',
  'copyright',
  'copyrightpage',
  'tableofcontents',
  'contents',
  'titlepage',
  'cover',
  'backcover',
  'colophon',
  'frontmatter',
]);

const FRONT_MATTER_PREFIX_REGEX =
  /^(?:版权信息|版权页|版权声明|图书在版编目|cip数据|内容简介|内容提要|书名页|扉页|封底|封面|总目录|目录)(?:$|\s|[:：·・\-—/|（(【\[])/;

const REAL_CHAPTER_PREFIX_REGEX = /^(?:第\s*[0-9一二三四五六七八九十百千万两零〇]+\s*[章节部篇回卷]|chapter\s+\d+|part\s+\d+)/i;

/**
 * 识别版权页、目录、扉页、封底、书名页、内容简介等前置/后置非正文节标题。
 * 这些节仍保留在章节目录中供用户正常阅读，但在挑选默认练习卡/推荐卡时自动跳过。
 */
export function isFrontMatterSectionTitle(title: string): boolean {
  if (typeof title !== 'string') return false;
  const trimmed = title.trim();
  if (!trimmed) return false;

  const withoutSplit = stripSplitSuffix(trimmed);
  if (REAL_CHAPTER_PREFIX_REGEX.test(withoutSplit)) {
    return false;
  }

  const strippedDecorations = withoutSplit
    .replace(/^[\s【】\[\]（）()《》<>「」『』·・\-—_:：.。]+/, '')
    .replace(/[\s【】\[\]（）()《》<>「」『』·・\-—_:：.。]+$/, '')
    .trim();
  if (!strippedDecorations) return false;

  const compactLower = strippedDecorations.replace(/\s+/g, '').toLowerCase();
  if (FRONT_MATTER_EXACT_TITLES.has(compactLower)) {
    return true;
  }
  return FRONT_MATTER_PREFIX_REGEX.test(strippedDecorations.toLowerCase());
}

function isFrontMatterCard(card: KnowledgeItem): boolean {
  const raw = card.rawSourceText?.trim();
  if (raw) {
    if (isBoilerplateContentCard(card)) return true;
    // Some EPUB spines contain a divider with only a part name.
    if (raw.length < 30 && !/[。！？!?.]/.test(raw) &&
        /^(?:第.{1,5}[篇卷章部]|part\s|章节|模块)/i.test(card.chapterTitle?.trim() || '')) return true;
  }
  const candidates = [card.sectionTitle, card.chapterTitle, card.title];
  return candidates.some((t) =>
    typeof t === 'string' && t.trim().length > 0
      ? isFrontMatterSectionTitle(t)
      : false
  );
}

/**
 * 评估一本书卡片集合的本机隐私权限分级：
 * - `all_local`：全书所有卡均为 `localOnly === true`
 * - `partial_local`：部分章节/卡片为 `localOnly === true`
 * - `public`：全书无 `localOnly` 卡片（或空集合）
 */
export function resolveBookPrivacyScope(
  cards: readonly KnowledgeItem[]
): BookPrivacyScopeResult {
  const totalCount = cards.length;
  if (totalCount <= 0) {
    return { scope: 'public', localOnlyCount: 0, totalCount: 0 };
  }
  let localOnlyCount = 0;
  for (const card of cards) {
    if (card.localOnly === true) {
      localOnlyCount += 1;
    }
  }
  if (localOnlyCount === 0) {
    return { scope: 'public', localOnlyCount: 0, totalCount };
  }
  if (localOnlyCount >= totalCount) {
    return { scope: 'all_local', localOnlyCount, totalCount };
  }
  return { scope: 'partial_local', localOnlyCount, totalCount };
}

/**
 * 防虚高进度百分比计算：
 * - totalCount <= 0 或 count <= 0 -> 0
 * - count >= totalCount -> 100
 * - 其余严格向下取整并上限 99（如 249/250 -> 99%，绝不四舍五入虚高为 100%）
 */
export function computeProgressPercent(
  count: number,
  totalCount: number
): number {
  if (totalCount <= 0 || count <= 0) return 0;
  if (count >= totalCount) return 100;
  return Math.min(99, Math.floor((count / totalCount) * 100));
}

/**
 * 计算兼容 `BookShelfItem.progressPercent` 的学习进度：
 * - 当全书/全章全部卡片都已达到 `mastered` 时返回 100；
 * - 当全部卡片已触达（learnedCount >= totalCount）但尚未全部掌握（如单节书答错设为 learning）时，
 *   严格按 `masteredCount / totalCount` 计算（单节答错 -> 0%，绝不显示 100%！）；
 * - 其余场景按防虚高向下取整公式计算 `learnedCount / totalCount`。
 */
function computeBookLearningProgressPercent(
  learnedCount: number,
  masteredCount: number,
  totalCount: number
): number {
  if (totalCount <= 0) return 0;
  if (masteredCount >= totalCount) return 100;
  if (learnedCount >= totalCount) {
    return computeProgressPercent(masteredCount, totalCount);
  }
  return computeProgressPercent(learnedCount, totalCount);
}

function compareCardsInBook(a: KnowledgeItem, b: KnowledgeItem): number {
  const secA = a.sectionIndex ?? 0;
  const secB = b.sectionIndex ?? 0;
  if (secA !== secB) return secA - secB;
  const createdCmp = a.createdAt.localeCompare(b.createdAt);
  if (createdCmp !== 0) return createdCmp;
  return a.id.localeCompare(b.id);
}

function resolveDominantDimension(cards: readonly KnowledgeItem[]): Dimension {
  const counts = new Map<Dimension, number>();
  for (const card of cards) {
    counts.set(card.dimension, (counts.get(card.dimension) ?? 0) + 1);
  }
  let best: Dimension = cards[0]?.dimension ?? 'empathy';
  let bestCount = -1;
  for (const [dim, count] of counts.entries()) {
    if (count > bestCount) {
      best = dim;
      bestCount = count;
    }
  }
  return best;
}

function maxIsoTimestamp(cards: readonly KnowledgeItem[]): IsoUtcString {
  let latest = '';
  for (const card of cards) {
    if (card.updatedAt > latest) {
      latest = card.updatedAt;
    }
  }
  return latest;
}

function pickPracticeTarget(chapters: readonly EnhancedBookChapterSummary[]): {
  continueChapter: EnhancedBookChapterSummary | null;
  continueCard: KnowledgeItem | null;
} {
  const findFirst = (
    predicate: (card: KnowledgeItem) => boolean,
    skipFrontMatter: boolean
  ): {
    continueChapter: EnhancedBookChapterSummary;
    continueCard: KnowledgeItem;
  } | null => {
    for (const chapter of chapters) {
      const matched = chapter.cards.find((card) => {
        if (skipFrontMatter && isFrontMatterCard(card)) {
          return false;
        }
        return predicate(card);
      });
      if (matched) {
        return { continueChapter: chapter, continueCard: matched };
      }
    }
    return null;
  };

  // 先在正文节（跳过版权页/目录/扉页等前置非正文节）中挑选默认练习/推荐卡：new > review > learning > 首张正文卡
  for (const skipFrontMatter of [true, false]) {
    const firstNew = findFirst((c) => c.mastery === 'new', skipFrontMatter);
    if (firstNew) return firstNew;

    const firstReview = findFirst(
      (c) => c.mastery === 'review',
      skipFrontMatter
    );
    if (firstReview) return firstReview;

    const firstLearning = findFirst(
      (c) => c.mastery === 'learning',
      skipFrontMatter
    );
    if (firstLearning) return firstLearning;

    const firstAny = findFirst(() => true, skipFrontMatter);
    if (firstAny) return firstAny;
  }

  return {
    continueChapter: null,
    continueCard: null,
  };
}

function pickReadingContinueTarget(
  chapters: readonly EnhancedBookChapterSummary[],
  readingEntry: BookReadingProgressEntry | undefined,
  completedCardIdSet: ReadonlySet<string>,
  fallbackPractice: {
    continueChapter: EnhancedBookChapterSummary | null;
    continueCard: KnowledgeItem | null;
  }
): {
  readingContinueChapter: EnhancedBookChapterSummary | null;
  readingContinueCard: KnowledgeItem | null;
} {
  const savedCardId = readingEntry?.cardId?.trim() || '';
  if (savedCardId.length > 0) {
    for (const chapter of chapters) {
      const matched = chapter.cards.find((c) => c.id === savedCardId);
      if (matched) {
        return {
          readingContinueChapter: chapter,
          readingContinueCard: matched,
        };
      }
    }
  }

  if (completedCardIdSet.size > 0) {
    for (const skipFrontMatter of [true, false]) {
      for (const chapter of chapters) {
        const nextUnread = chapter.cards.find((card) => {
          if (skipFrontMatter && isFrontMatterCard(card)) return false;
          return !completedCardIdSet.has(card.id);
        });
        if (nextUnread) {
          return {
            readingContinueChapter: chapter,
            readingContinueCard: nextUnread,
          };
        }
      }
    }
  }

  return {
    readingContinueChapter: fallbackPractice.continueChapter,
    readingContinueCard: fallbackPractice.continueCard,
  };
}

function bookReadingTargets(
  chapters: readonly EnhancedBookChapterSummary[],
  entry: BookReadingProgressEntry | undefined,
  completed: ReadonlySet<string>,
  practiceChapter: EnhancedBookChapterSummary | null,
  practiceCard: KnowledgeItem | null,
) {
  const reading = pickReadingContinueTarget(chapters, entry, completed, {
    continueChapter: practiceChapter, continueCard: practiceCard,
  });
  const explicit = entry?.cardId?.trim() && reading.readingContinueCard?.id === entry.cardId.trim();
  return {
    ...reading,
    continueChapter: explicit ? reading.readingContinueChapter : practiceChapter,
    continueCard: explicit ? reading.readingContinueCard : practiceCard,
    practiceChapter,
    practiceCard,
  };
}

/** 换章或已读变化时沿用书架已有的分组、封面和学习状态。只替换统计发生变化的章节。 */
export function updateBookReadingProgress(
  book: EnhancedBookShelfItem,
  entry: BookReadingProgressEntry,
  previous?: BookReadingProgressEntry,
): EnhancedBookShelfItem {
  const saved = entry.cardId?.trim();
  if (previous && entry.completedCardIds === previous.completedCardIds) {
    if (saved === previous.cardId?.trim()) return book;
    if (saved) {
      for (const chapter of book.chapters) {
        const card = chapter.cards.find(item => item.id === saved);
        if (card) return {
          ...book, continueChapter: chapter, continueCard: card,
          readingContinueChapter: chapter, readingContinueCard: card,
        };
      }
    }
  }

  const requested = new Set((entry.completedCardIds ?? []).map(id => id.trim()).filter(Boolean));
  const completed = new Set<string>();
  let chapters = book.chapters;
  let practiceChapter = book.practiceChapter;
  for (const [index, chapter] of book.chapters.entries()) {
    let readCardsCount = 0;
    for (const card of chapter.cards) {
      if (!requested.has(card.id)) continue;
      readCardsCount++;
      completed.add(card.id);
    }
    if (readCardsCount === chapter.readCardsCount) continue;
    if (chapters === book.chapters) chapters = [...chapters];
    const next = {
      ...chapter, readCardsCount,
      readProgressPercent: computeProgressPercent(readCardsCount, chapter.totalCount),
    };
    chapters[index] = next;
    if (chapter === practiceChapter) practiceChapter = next;
  }
  return {
    ...book, chapters,
    readCardsCount: completed.size,
    readProgressPercent: computeProgressPercent(completed.size, book.totalCards),
    ...bookReadingTargets(chapters, entry, completed, practiceChapter, book.practiceCard),
  };
}

interface RawChapterBucket {
  readonly key: string;
  chapterId: string | null;
  chapterIndex: number;
  chapterTitle: string;
  readonly firstSectionOrder: number;
  readonly cards: KnowledgeItem[];
}

function buildChaptersForBook(
  bookId: string,
  cards: readonly KnowledgeItem[],
  catalogChapters?: readonly BookCatalogChapterMeta[],
  completedCardIdSet?: ReadonlySet<string>
): EnhancedBookChapterSummary[] {
  const sortedCards = [...cards].sort(compareCardsInBook);
  const catalogById = new Map<string, BookCatalogChapterMeta>();
  const catalogByIndex = new Map<number, BookCatalogChapterMeta>();
  if (catalogChapters) {
    for (const ch of catalogChapters) {
      catalogById.set(ch.id, ch);
      catalogByIndex.set(ch.index, ch);
    }
  }

  // 零散笔记虚拟书合并为单一章节，确保轻量浏览不产生碎片章节
  if (bookId === LOOSE_NOTES_BOOK_ID) {
    const totalCount = sortedCards.length;
    const learnedCount = sortedCards.filter((c) => c.mastery !== 'new').length;
    const masteredCount = sortedCards.filter(
      (c) => c.mastery === 'mastered'
    ).length;
    const readCardsCount = completedCardIdSet
      ? sortedCards.filter((c) => completedCardIdSet.has(c.id)).length
      : 0;
    const firstCard = sortedCards[0];
    return [
      {
        chapterId: `${LOOSE_NOTES_BOOK_ID}-ch-1`,
        chapterIndex: 1,
        chapterTitle: '全部零散笔记',
        summary: firstCard?.summary ?? '日常随手记录的灵感与实战复盘笔记。',
        practiceScenario: firstCard
          ? `我们来聊聊你记录的「${firstCard.title}」：最近一次遇到类似场景时，你当时是怎么回应的？`
          : '挑一条你最近记下的沟通心得，我们一起模拟一遍实战开口吧。',
        cards: sortedCards,
        learnedCount,
        masteredCount,
        totalCount,
        progressPercent: computeBookLearningProgressPercent(
          learnedCount,
          masteredCount,
          totalCount
        ),
        masteryPercent: computeProgressPercent(masteredCount, totalCount),
        readCardsCount,
        readProgressPercent: computeProgressPercent(readCardsCount, totalCount),
      },
    ];
  }

  const bucketMap = new Map<string, RawChapterBucket>();
  const bucketOrder: RawChapterBucket[] = [];

  for (let i = 0; i < sortedCards.length; i += 1) {
    const card = sortedCards[i]!;
    const rawChapterIndex =
      card.chapterIndex !== undefined && card.chapterIndex > 0
        ? Math.floor(card.chapterIndex)
        : 0;
    const rawChapterId = card.chapterId?.trim() || null;
    const rawChapterTitle = card.chapterTitle?.trim() || '';
    const rawSectionTitle = card.sectionTitle?.trim() || '';
    const normalizedBaseSectionTitle = rawSectionTitle
      ? stripSplitSuffix(rawSectionTitle)
      : '';

    // 真实章节归并键：优先按 chapterIndex（确保长章节多张拆分卡 100% 合并到同一章），
    // 其次按 chapterId / chapterTitle，再次按去掉 (1/2) 拆卡后缀的 sectionTitle。
    let bucketKey: string;
    if (rawChapterIndex > 0) {
      bucketKey = `idx:${rawChapterIndex}`;
    } else if (rawChapterId) {
      bucketKey = `id:${rawChapterId}`;
    } else if (rawChapterTitle) {
      bucketKey = `title:${rawChapterTitle}`;
    } else if (normalizedBaseSectionTitle) {
      bucketKey = `secTitle:${normalizedBaseSectionTitle}`;
    } else {
      bucketKey = `fallback:${card.sectionIndex ?? i + 1}:${card.id}`;
    }

    let bucket = bucketMap.get(bucketKey);
    if (!bucket) {
      const catalogMeta =
        (rawChapterId ? catalogById.get(rawChapterId) : undefined) ??
        (rawChapterIndex > 0 ? catalogByIndex.get(rawChapterIndex) : undefined);

      bucket = {
        key: bucketKey,
        chapterId: rawChapterId ?? catalogMeta?.id ?? null,
        chapterIndex: rawChapterIndex || catalogMeta?.index || 0,
        chapterTitle:
          catalogMeta?.title ||
          rawChapterTitle ||
          normalizedBaseSectionTitle ||
          card.title,
        firstSectionOrder: card.sectionIndex ?? i + 1,
        cards: [],
      };
      bucketMap.set(bucketKey, bucket);
      bucketOrder.push(bucket);
    } else {
      if (!bucket.chapterId && rawChapterId) {
        bucket.chapterId = rawChapterId;
      }
      if (!bucket.chapterTitle && rawChapterTitle) {
        bucket.chapterTitle = rawChapterTitle;
      }
    }

    bucket.cards.push(card);
  }

  // 按真实 chapterIndex 升序排列（无 chapterIndex 的老章节按首次出现顺序排在后面）
  bucketOrder.sort((a, b) => {
    const aHasIdx = a.chapterIndex > 0;
    const bHasIdx = b.chapterIndex > 0;
    if (aHasIdx && bHasIdx && a.chapterIndex !== b.chapterIndex) {
      return a.chapterIndex - b.chapterIndex;
    }
    if (aHasIdx !== bHasIdx) {
      return aHasIdx ? -1 : 1;
    }
    if (a.firstSectionOrder !== b.firstSectionOrder) {
      return a.firstSectionOrder - b.firstSectionOrder;
    }
    return a.key.localeCompare(b.key);
  });

  return bucketOrder.map((bucket, idx) => {
    const resolvedIndex = bucket.chapterIndex > 0 ? bucket.chapterIndex : idx + 1;
    const catalogMeta =
      (bucket.chapterId ? catalogById.get(bucket.chapterId) : undefined) ??
      catalogByIndex.get(resolvedIndex);

    const chapterId =
      bucket.chapterId ?? catalogMeta?.id ?? `${bookId}-ch-${resolvedIndex}`;
    const chapterTitle =
      catalogMeta?.title ||
      bucket.chapterTitle ||
      `第 ${resolvedIndex} 章`;
    const chapterCards = [...bucket.cards].sort(compareCardsInBook);
    const totalCount = chapterCards.length;
    const learnedCount = chapterCards.filter((c) => c.mastery !== 'new').length;
    const masteredCount = chapterCards.filter(
      (c) => c.mastery === 'mastered'
    ).length;
    const readCardsCount = completedCardIdSet
      ? chapterCards.filter((c) => completedCardIdSet.has(c.id)).length
      : 0;
    const firstCard = chapterCards[0];

    const summary =
      catalogMeta?.summary ||
      firstCard?.summary ||
      `围绕「${chapterTitle}」展开的核心沟通要点。`;
    const practiceScenario =
      catalogMeta?.practiceScenario ||
      (firstCard
        ? `现在进入「${chapterTitle}」实战陪练：假设你刚遇到和「${firstCard.title}」相关的对话场景，试着用一句话温和而清晰地开口回应吧。`
        : `现在进入「${chapterTitle}」实战陪练，试着说出你的第一句回应。`);

    return {
      chapterId,
      chapterIndex: resolvedIndex,
      chapterTitle,
      summary,
      practiceScenario,
      cards: chapterCards,
      learnedCount,
      masteredCount,
      totalCount,
      progressPercent: computeBookLearningProgressPercent(
        learnedCount,
        masteredCount,
        totalCount
      ),
      masteryPercent: computeProgressPercent(masteredCount, totalCount),
      readCardsCount,
      readProgressPercent: computeProgressPercent(readCardsCount, totalCount),
    };
  });
}

// ---------------------------------------------------------------------------
// 3. 书架构建、继续学习、专题筛选与图书馆统计
// ---------------------------------------------------------------------------

/** 旧版导入可能只有来源分组，有独立书号时分组不再是另一个书号。 */
export function bookOwnerId(
  item: Pick<KnowledgeItem, 'bookId' | 'sourceGroupId'> | null | undefined
): string | null {
  return item?.bookId?.trim() || item?.sourceGroupId?.trim() || null;
}

/** 书架还将没有书号的卡片收进两个虚拟书目。 */
export function shelfGroupId(item: KnowledgeItem): string {
  return bookOwnerId(item) ??
    (item.source === 'user' ? LOOSE_NOTES_BOOK_ID : BUILTIN_ESSENTIALS_BOOK_ID);
}

/**
 * 将知识卡聚合为书架列表：
 * - 优先按 `bookId` 归书，其次按 `sourceGroupId` 归书；
 * - 同一本书内按真实 `chapterIndex` 归并章节，彻底解决长章节拆多卡被误计为多章的问题；
 * - 无 `bookId`/`sourceGroupId` 的用户零散笔记归入「我的零散笔记」虚拟书，确保零丢失。
 */
export function buildBookShelf(
  items: readonly KnowledgeItem[],
  builtinBooks?: readonly BookCatalogMetaWithCategory[],
  readingProgressMap?: BookReadingProgressMap
): EnhancedBookShelfItem[] {
  if (items.length === 0) {
    return [];
  }

  const catalogById = new Map<string, BookCatalogMetaWithCategory>();
  if (builtinBooks) {
    for (const book of builtinBooks) {
      catalogById.set(book.id, book);
    }
  }

  const groups = new Map<string, KnowledgeItem[]>();

  for (const item of items) {
    const bookKey = shelfGroupId(item);

    const existing = groups.get(bookKey);
    if (existing) {
      existing.push(item);
    } else {
      groups.set(bookKey, [item]);
    }
  }

  const shelf: EnhancedBookShelfItem[] = [];

  for (const [bookId, groupCards] of groups.entries()) {
    const catalogMeta = catalogById.get(bookId);
    const readingEntry = readingProgressMap?.[bookId];
    const bookCardIdSet = new Set(groupCards.map((c) => c.id));
    const completedCardIdSet = new Set(
      (readingEntry?.completedCardIds ?? [])
        .map((id) => id.trim())
        .filter((id) => id.length > 0 && bookCardIdSet.has(id))
    );

    const chapters = buildChaptersForBook(
      bookId,
      groupCards,
      catalogMeta?.chapters,
      completedCardIdSet
    );
    const allCards = chapters.flatMap((ch) => ch.cards);
    const totalCards = allCards.length;
    const learnedCards = allCards.filter((c) => c.mastery !== 'new').length;
    const masteredCards = allCards.filter(
      (c) => c.mastery === 'mastered'
    ).length;
    const masteryPercent = computeProgressPercent(masteredCards, totalCards);
    const readCardsCount = completedCardIdSet.size;
    const readProgressPercent = computeProgressPercent(
      readCardsCount,
      totalCards
    );
    const progressPercent = computeBookLearningProgressPercent(
      learnedCards,
      masteredCards,
      totalCards
    );

    const practiceTarget = pickPracticeTarget(chapters);
    const targets = bookReadingTargets(
      chapters, readingEntry, completedCardIdSet, practiceTarget.continueChapter, practiceTarget.continueCard
    );

    const dimension =
      catalogMeta?.dimension ?? resolveDominantDimension(allCards);
    const topicMeta = LIBRARY_TOPIC_MAP[dimension];
    const firstCard = allCards[0]!;

    const isLooseNotes = bookId === LOOSE_NOTES_BOOK_ID;
    const isBuiltinEssentials = bookId === BUILTIN_ESSENTIALS_BOOK_ID;

    const firstBookTitle =
      allCards.find((c) => (c.bookTitle?.trim().length ?? 0) > 0)?.bookTitle?.trim() ||
      '';
    const firstBookAuthor =
      allCards.find((c) => (c.bookAuthor?.trim().length ?? 0) > 0)?.bookAuthor?.trim() ||
      '';
    const firstCoverColor =
      allCards
        .find((c) => (c.bookCoverColor?.trim().length ?? 0) > 0)
        ?.bookCoverColor?.trim() || '';

    const source: BookShelfItem['source'] = catalogMeta
      ? 'builtin'
      : allCards.every((c) => c.source === 'builtin')
        ? 'builtin'
        : 'user';

    const title = isLooseNotes
      ? '我的零散笔记'
      : isBuiltinEssentials
        ? '晴语沟通精华'
        : catalogMeta?.title ||
          firstBookTitle ||
          cleanSourceLabelAsBookTitle(firstCard.sourceLabel) ||
          firstCard.title;

    const author = isLooseNotes
      ? '我的随手整理'
      : isBuiltinEssentials
        ? '晴语原创精读'
        : catalogMeta?.author ||
          firstBookAuthor ||
          (source === 'builtin' ? '晴语原创精读' : '我的导入书单');

    const subtitle = isLooseNotes
      ? '独立记录的日常灵感与沟通心得'
      : isBuiltinEssentials
        ? '覆盖日常沟通、表达与共情的核心实战精华'
        : catalogMeta?.subtitle ||
          chapters[0]?.summary ||
          firstCard.summary;

    const categoryId = catalogMeta?.categoryId?.trim() || undefined;
    const categoryLabel = resolveBookCategoryLabel(
      categoryId,
      catalogMeta?.categoryLabel,
      dimension
    );
    const coverColor =
      catalogMeta?.coverColor || firstCoverColor || topicMeta.coverColor;
    const coverAccent = catalogMeta?.coverAccent || topicMeta.coverAccent;
    const privacy = resolveBookPrivacyScope(allCards);
    const localOnly = privacy.scope === 'all_local';
    const lastUpdatedAt = maxIsoTimestamp(allCards);
    const recommendedOrder = isLooseNotes
      ? 9999
      : isBuiltinEssentials
        ? 500
        : (catalogMeta?.recommendedOrder ?? 1000);

    shelf.push({
      id: bookId,
      title,
      author,
      subtitle,
      dimension,
      ...(categoryId ? { categoryId } : {}),
      categoryLabel,
      coverColor,
      coverAccent,
      source,
      localOnly,
      privacyScope: privacy.scope,
      localOnlyCount: privacy.localOnlyCount,
      chapters,
      totalCards,
      learnedCards,
      masteredCards,
      progressPercent,
      masteryPercent,
      readCardsCount,
      readProgressPercent,
      ...targets,
      lastUpdatedAt,
      recommendedOrder,
    });
  }

  shelf.sort((a, b) => {
    if (a.recommendedOrder !== b.recommendedOrder) {
      return a.recommendedOrder - b.recommendedOrder;
    }
    const updatedCmp = b.lastUpdatedAt.localeCompare(a.lastUpdatedAt);
    if (updatedCmp !== 0) {
      return updatedCmp;
    }
    return a.id.localeCompare(b.id);
  });

  return shelf;
}

/** 忽略旧目录中已移除的卡片和重复 ID。只遍历一次目录，避免接近读完时逐条全书查找。 */
function countCompletedCards(book: BookShelfItem, completedIds: readonly string[]): number {
  const remaining = new Set(completedIds.map(id => id.trim()).filter(Boolean));
  const total = remaining.size;
  for (const chapter of book.chapters) {
    for (const card of chapter.cards) {
      if (remaining.delete(card.id) && !remaining.size) return total;
    }
  }
  return total - remaining.size;
}

function formatContinueLabel(book: BookShelfItem): string {
  const enhanced = book as Partial<EnhancedBookShelfItem>;
  const masteredComplete =
    book.totalCards > 0 && book.masteredCards >= book.totalCards;
  if (masteredComplete) {
    return `重温《${book.title}》 · 已完成 100%`;
  }
  const readPct =
    typeof enhanced.readProgressPercent === 'number'
      ? enhanced.readProgressPercent
      : 0;
  if (readPct > 0) {
    return readPct >= 100
      ? `继续巩固《${book.title}》 · 已读完 100%`
      : `继续阅读《${book.title}》 · 已读 ${readPct}%`;
  }
  if (book.progressPercent <= 0) {
    return book.learnedCards > 0
      ? `继续巩固《${book.title}》 · 掌握 0%`
      : `开始精读《${book.title}》`;
  }
  return `继续学习《${book.title}》 · 已学 ${book.progressPercent}%`;
}

/**
 * 解析「继续学习 / 继续阅读」优先入口：
 * 1. 若传入 `readingProgressMap` 且命中有真实阅读位置的书，优先续读该书 `readingProgressMap[bookId].cardId`；
 * 2. 若传入 `recentCardId` 且所在图书尚未 100% 掌握，优先定位该书及其续读/下一张待学卡；
 * 3. 否则优先选择学习中且尚未 100% 掌握的书（进度 > 0 且 < 100，按最近更新时间优先）；
 * 4. 否则选择推荐顺序第一本尚未掌握完成的书（如《非暴力沟通》），全部完成则推荐首本重温。
 */
export function resolveContinueLearning(
  shelf: readonly BookShelfItem[],
  recentCardId?: string | null,
  readingProgressMap?: BookReadingProgressMap
): ContinueLearningState | null {
  if (shelf.length === 0) {
    return null;
  }

  const findBookReadingTarget = (
    book: BookShelfItem
  ): {
    chapter: BookChapterSummary | null;
    card: KnowledgeItem | null;
    progressPercent: number;
  } | null => {
    const savedId = readingProgressMap?.[book.id]?.cardId?.trim() || '';
    if (savedId.length > 0) {
      for (const chapter of book.chapters) {
        const found = chapter.cards.find((c) => c.id === savedId);
        if (found) {
          const completedIds = readingProgressMap?.[book.id]?.completedCardIds;
          const pct =
            completedIds && completedIds.length > 0
              ? computeProgressPercent(countCompletedCards(book, completedIds), book.totalCards)
              : book.progressPercent;
          return {
            chapter,
            card: found,
            progressPercent: pct,
          };
        }
      }
    }
    return null;
  };

  // 1. 优先命中 recentCardId 所属且未完成的图书
  const targetRecentId = recentCardId?.trim() || '';
  if (targetRecentId.length > 0) {
    for (const book of shelf) {
      for (const chapter of book.chapters) {
        const matchedCard = chapter.cards.find((c) => c.id === targetRecentId);
        if (matchedCard && book.progressPercent < 100) {
          const readingTarget = findBookReadingTarget(book);
          if (readingTarget) {
            return {
              book,
              chapter: readingTarget.chapter,
              card: readingTarget.card,
              progressPercent: readingTarget.progressPercent,
              label: formatContinueLabel(book),
            };
          }
          const nextCard =
            matchedCard.mastery === 'new'
              ? matchedCard
              : (book.continueCard ?? matchedCard);
          const nextChapter =
            book.chapters.find((ch) =>
              ch.cards.some((c) => c.id === nextCard.id)
            ) ?? chapter;
          return {
            book,
            chapter: nextChapter,
            card: nextCard,
            progressPercent: book.progressPercent,
            label: formatContinueLabel(book),
          };
        }
      }
    }
  }

  // 2. 选择学习中或阅读中且未 100% 掌握的书，最近更新优先
  const inProgressBooks = shelf.filter((b) => {
    const enhanced = b as Partial<EnhancedBookShelfItem>;
    const readPct =
      typeof enhanced.readProgressPercent === 'number'
        ? enhanced.readProgressPercent
        : 0;
    const hasSavedReading = Boolean(readingProgressMap?.[b.id]?.cardId?.trim());
    return (
      (b.progressPercent > 0 && b.progressPercent < 100) ||
      (readPct > 0 && readPct < 100) ||
      (hasSavedReading && b.masteredCards < b.totalCards)
    );
  });
  if (inProgressBooks.length > 0) {
    const picked = [...inProgressBooks].sort((a, b) => {
      const updatedCmp = b.lastUpdatedAt.localeCompare(a.lastUpdatedAt);
      if (updatedCmp !== 0) return updatedCmp;
      return a.recommendedOrder - b.recommendedOrder;
    })[0]!;
    const readingTarget = findBookReadingTarget(picked);
    if (readingTarget) {
      return {
        book: picked,
        chapter: readingTarget.chapter,
        card: readingTarget.card,
        progressPercent: readingTarget.progressPercent,
        label: formatContinueLabel(picked),
      };
    }
    return {
      book: picked,
      chapter: picked.continueChapter,
      card: picked.continueCard,
      progressPercent: picked.progressPercent,
      label: formatContinueLabel(picked),
    };
  }

  // 3. 选择推荐顺序第一本尚未 100% 完成的书；全部完成则取第一本重温
  const ordered = [...shelf].sort((a, b) => {
    if (a.recommendedOrder !== b.recommendedOrder) {
      return a.recommendedOrder - b.recommendedOrder;
    }
    return a.id.localeCompare(b.id);
  });
  const firstUnfinished =
    ordered.find((b) => b.progressPercent < 100) ?? ordered[0]!;
  const readingTarget = findBookReadingTarget(firstUnfinished);
  if (readingTarget) {
    return {
      book: firstUnfinished,
      chapter: readingTarget.chapter,
      card: readingTarget.card,
      progressPercent: readingTarget.progressPercent,
      label: formatContinueLabel(firstUnfinished),
    };
  }
  return {
    book: firstUnfinished,
    chapter: firstUnfinished.continueChapter,
    card: firstUnfinished.continueCard,
    progressPercent: firstUnfinished.progressPercent,
    label: formatContinueLabel(firstUnfinished),
  };
}

/** 按 6 大专题筛选书架图书；传入 `'all'` 返回完整浅拷贝列表 */
export function filterBookShelfByTopic(
  shelf: readonly BookShelfItem[],
  dimension: Dimension | 'all'
): BookShelfItem[] {
  if (dimension === 'all') {
    return [...shelf];
  }
  return shelf.filter((book) => book.dimension === dimension);
}

/** 计算成长图书馆顶部统计摘要 */
export function computeLibraryStats(
  items: readonly KnowledgeItem[],
  today: LocalDateString,
  favoriteCount?: number
): LibraryStats {
  let dueReviewCount = 0;
  let bookmarkedInItems = 0;
  let learnedCards = 0;
  const books = new Set<string>();
  const isDue = createReviewDueCheck(today);

  for (const item of items) {
    books.add(shelfGroupId(item));
    if (isDue(item)) {
      dueReviewCount += 1;
    }
    if (item.bookmarked) {
      bookmarkedInItems += 1;
    }
    if (item.mastery !== 'new') {
      learnedCards += 1;
    }
  }

  return {
    totalCards: items.length,
    dueReviewCount,
    bookmarkedCount:
      favoriteCount !== undefined ? favoriteCount : bookmarkedInItems,
    totalBooks: books.size,
    learnedCards,
  };
}
