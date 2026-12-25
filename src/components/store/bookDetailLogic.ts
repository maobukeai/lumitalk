/**
 * 晴语（LumiTalk）图书详情弹窗 · 方案 A（氛围光晕冰透精装卡）纯逻辑模块
 *
 * 负责：
 * - 去噪提炼精装书封右侧的唯一主徽标、作者/分类/年份副行与来源/体积次行；
 * - 合并原版上下重复的「练习预览 + 可以这样练」情景列表（零重复文案，首卡保留引导提示）；
 * - 推导「用这本对话 / 开始阅读 / 去阅读 / 书架」等全部按钮文案与状态。
 */

export interface BookDetailHeroSummary {
  /** 左上唯一核心格式/状态徽标（如 `EPUB · 77 章` / `PDF · 2.4 MB`） */
  readonly formatBadge: string;
  /** 作者 · 分类 · 年份 单行 */
  readonly byline: string;
  /** 来源 · 文件体积 单行（如 `我的成长书库 · 685 KB`） */
  readonly sourceLine: string;
}

export function formatBookDetailFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

export function buildBookDetailHeroSummary(params: {
  readonly format: string;
  readonly chapterCount?: number;
  readonly sizeBytes?: number;
  readonly author?: string;
  readonly categoryLabel?: string;
  readonly year?: number | string;
  readonly sourceName?: string;
  readonly protocolLabel?: string;
}): BookDetailHeroSummary {
  const fmt = (params.format || 'book').toUpperCase();
  const hasChapters = typeof params.chapterCount === 'number' && params.chapterCount > 0;
  const sizeStr = formatBookDetailFileSize(params.sizeBytes ?? 0);

  const formatBadge = hasChapters
    ? `${fmt} · ${params.chapterCount} 章`
    : sizeStr
      ? `${fmt} · ${sizeStr}`
      : `云端 ${fmt}`;

  const byline = [
    params.author?.trim(),
    params.categoryLabel?.trim(),
    params.year ? String(params.year).trim() : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const sourcePart = params.sourceName?.trim()
    ? params.protocolLabel?.trim()
      ? `${params.sourceName.trim()} (${params.protocolLabel.trim()})`
      : params.sourceName.trim()
    : '';
  const sourceLine = [sourcePart, hasChapters ? sizeStr : ''].filter(Boolean).join(' · ');

  return { formatBadge, byline, sourceLine };
}

export interface BookDetailScenarioInput {
  readonly id: string;
  readonly tag: string;
  readonly role: string;
  readonly promptLine1: string;
  readonly promptLine2: string;
}

export interface BookDetailFirstPracticeInput {
  readonly eyebrow: string;
  readonly heading: string;
  readonly methodLine: string;
}

export interface BookDetailMergedPracticeItem {
  readonly id: string;
  readonly scenario: BookDetailScenarioInput | null;
  readonly badge: string;
  readonly prompt: string;
  readonly methodHint?: string;
  readonly isRecommended: boolean;
}

/**
 * 将「默认先练方法」与「可以这样练情景列表」去重融合：
 * - 若有推荐情景，首条情景融合首章引导 `methodLine`，不再单独多画一块重复绿框；
 * - 若情景列表为空但存在 `firstPractice`，仍优雅退化为 1 张单卡引导。
 */
export function buildMergedBookPracticeItems(
  scenarios: readonly BookDetailScenarioInput[],
  firstPractice: BookDetailFirstPracticeInput | null | undefined
): BookDetailMergedPracticeItem[] {
  if (scenarios.length > 0) {
    return scenarios.map((sc, idx) => ({
      id: sc.id,
      scenario: sc,
      badge: `${sc.tag} · 面对${sc.role}`,
      prompt: `“${sc.promptLine1}${sc.promptLine2}”`,
      ...(idx === 0 && firstPractice?.methodLine?.trim()
        ? { methodHint: firstPractice.methodLine.trim() }
        : {}),
      isRecommended: idx === 0,
    }));
  }
  if (firstPractice) {
    return [
      {
        id: 'default-first-practice',
        scenario: null,
        badge: firstPractice.eyebrow,
        prompt: firstPractice.heading,
        ...(firstPractice.methodLine.trim()
          ? { methodHint: firstPractice.methodLine.trim() }
          : {}),
        isRecommended: true,
      },
    ];
  }
  return [];
}
