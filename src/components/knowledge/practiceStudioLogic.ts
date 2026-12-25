import type { Dimension, KnowledgeItem } from '../../domain/types';

export interface PracticeQuizCardMeta {
  type: 'choice' | 'open';
  typeLabel: string;
  tag: string;
}

export interface PracticeQuizGroupItem {
  item: KnowledgeItem;
  globalIndex: number;
  compactTag: string;
  quizType: 'choice' | 'open';
  cleanSummary: string;
}

export interface PracticeQuizBookGroup {
  key: string;
  bookTitle: string;
  shortBookTitle: string;
  entries: PracticeQuizGroupItem[];
}

export interface ScenarioProgressSummary {
  completedCount: number;
  totalCount: number;
  percent: number;
}

const FRONT_MATTER_TITLE_RE =
  /^(?:第\s*[01一]\s*页|目录|目\s*录|封面|书名页|扉页|版权|版权页|版权信息|出版说明|出版信息|致谢|序言|序|前言|自序|引子|内容简介|作者简介|彩插|插图|推荐序|译者序|contents?|cover|title\s*page|copyright)$/i;

const COMPACT_TAG_MAP: Record<string, string> = {
  误区辨别选择: '误区辨别',
  真实话术改写: '话术改写',
  情景实战表达: '情景实战',
  核心原理转述: '原理转述',
  关键概念辨析: '概念辨析',
  观点迁移应用: '观点迁移',
};

/**
 * 识别明显属于电子书封面/目录/第1页等非正文杂项的知识点，
 * 让练习题单聚焦在真正有内容可练的章节。
 */
export function isLowValuePracticeSection(
  item: Pick<KnowledgeItem, 'title' | 'summary' | 'chapterTitle' | 'bookTitle'>
): boolean {
  const title = item.title.trim();
  if (!title) return true;
  if (FRONT_MATTER_TITLE_RE.test(title)) {
    return true;
  }
  const summary = (item.summary || '').trim();
  const bookTitle = (item.bookTitle || '').trim();
  // 识别被解析器归并为「《书名》 · 导语」但正文仅为「第1页 / 目录 / 书名复读」的封面杂项
  if (
    /·\s*导语$/.test(title) &&
    (/^(?:第\s*[01一]\s*页|目录|封面|版权)/.test(summary) || summary.length < 32)
  ) {
    return true;
  }
  // 如果标题极短且摘要仅仅是目录/书名复读，也归为低价值前置页
  if (
    /^(?:目录|前言|封面|第\s*1\s*页)/.test(title) &&
    (!summary || summary.length < 28 || (bookTitle && summary.replace(/\s+/g, '').includes(bookTitle.replace(/[：:\s]+/g, '').slice(0, 8))))
  ) {
    return true;
  }
  return false;
}

/**
 * 去除摘要开头与标题/章节名重复的前缀（许多解析章节会把章节名拼在摘要最前），让卡片与今日话题一眼读到真正正文。
 */
export function buildCleanPracticeSummary(
  item: Pick<KnowledgeItem, 'title' | 'summary' | 'chapterTitle'>,
  fallback = '基于你的书中章节动态生成问答'
): string {
  const raw = (item.summary || item.chapterTitle || '').replace(/\s+/g, ' ').trim();
  if (!raw) return fallback;
  const titleNorm = item.title.replace(/\s+/g, ' ').trim();
  let cleaned = raw;
  if (titleNorm && cleaned.startsWith(titleNorm)) {
    cleaned = cleaned.slice(titleNorm.length).replace(/^[\s·：:—–\-，,。]+/, '').trim();
  }
  const chapterNorm = (item.chapterTitle || '').replace(/\s+/g, ' ').trim();
  if (chapterNorm && cleaned.startsWith(chapterNorm)) {
    cleaned = cleaned.slice(chapterNorm.length).replace(/^[\s·：:—–\-，,。]+/, '').trim();
  }
  return cleaned || raw || fallback;
}

/**
 * 过滤非正文杂项，同时保证若整本书暂未拆分出其他正文时安全回退原列表，绝不产生假空态。
 */
export function filterMeaningfulPracticeCards(
  items: readonly KnowledgeItem[]
): KnowledgeItem[] {
  if (items.length === 0) return [];
  const filtered = items.filter((item) => !isLowValuePracticeSection(item));
  return filtered.length > 0 ? filtered : [...items];
}

/**
 * 提炼简短清晰的书名用于今日话题徽章与分组标题（剥离冗长副标题）。
 */
export function formatCompactBookTitle(
  rawTitle?: string | null,
  fallback = '我的书架',
  maxLength = 12
): string {
  const cleaned = (rawTitle ?? '')
    .trim()
    .replace(/^[《「『]+|[》」』]+$/g, '')
    .trim();
  if (!cleaned) return fallback;
  const primary = cleaned.split(/[：:—–\-（(]/)[0]?.trim() || cleaned;
  if (primary.length <= maxLength) return primary;
  return `${primary.slice(0, Math.max(2, maxLength - 1)).trimEnd()}…`;
}

/**
 * 将「情景选择 · 误区辨别选择」「开放问答 · 真实话术改写」精简为 4 字清爽题型徽章。
 */
export function formatCompactQuizTag(meta: Pick<PracticeQuizCardMeta, 'type' | 'tag'>): string {
  const raw = meta.tag.trim();
  if (COMPACT_TAG_MAP[raw]) return COMPACT_TAG_MAP[raw]!;
  if (raw.length > 0 && raw.length <= 4) return raw;
  if (raw.length > 4) return raw.slice(0, 4);
  return meta.type === 'choice' ? '情景选择' : '开放问答';
}

/**
 * 按书籍归组练习题目，保留原有推荐优先级，避免每行重复打印同一本长书名。
 */
export function groupPracticeQuizCardsByBook(
  items: readonly KnowledgeItem[],
  resolveMeta: (item: KnowledgeItem) => PracticeQuizCardMeta,
  dimensionLabelOf: (dimension: Dimension) => string
): PracticeQuizBookGroup[] {
  const groups: PracticeQuizBookGroup[] = [];
  const groupByKey = new Map<string, PracticeQuizBookGroup>();

  items.forEach((item, index) => {
    const rawBook = item.bookTitle?.trim() || dimensionLabelOf(item.dimension);
    const key = rawBook.toLowerCase();
    let group = groupByKey.get(key);
    if (!group) {
      group = {
        key,
        bookTitle: rawBook,
        shortBookTitle: formatCompactBookTitle(rawBook, dimensionLabelOf(item.dimension), 14),
        entries: [],
      };
      groupByKey.set(key, group);
      groups.push(group);
    }

    const meta = resolveMeta(item);
    const cleanSummary = buildCleanPracticeSummary(item);
    group.entries.push({
      item,
      globalIndex: index + 1,
      compactTag: formatCompactQuizTag(meta),
      quizType: meta.type,
      cleanSummary,
    });
  });

  return groups;
}

export function computeScenarioProgressSummary(
  scenarioIds: readonly string[],
  progressMap: ReadonlyMap<string, { attempts: number; completed: boolean }>
): ScenarioProgressSummary {
  const totalCount = scenarioIds.length;
  if (totalCount === 0) {
    return { completedCount: 0, totalCount: 0, percent: 0 };
  }
  let completedCount = 0;
  for (const id of scenarioIds) {
    if (progressMap.get(id)?.completed) completedCount += 1;
  }
  const percent = Math.round((completedCount / totalCount) * 100);
  return { completedCount, totalCount, percent };
}
