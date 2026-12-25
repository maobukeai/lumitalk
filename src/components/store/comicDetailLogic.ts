/**
 * 晴语（LumiTalk）漫画详情弹窗 · 方案 A（氛围光晕冰透海报卡）纯逻辑模块
 *
 * 负责去噪提炼元信息（合并冗余胶囊、提取精炼状态与副标题）、
 * 推导阅读主按钮文案以及解析无重复编号的 2 列徽章章节展示项。
 */

import { parseChapterBadgeAndTitle } from '../reader/comicTocLogic';
import type { ComicPreviewChapterItem } from './ComicChapterPreviewList';

export interface ComicDetailHeroSummary {
  /** 唯一顶部状态轻标（连载中 / 已追漫 / 暂无可读章节 / 已入架） */
  readonly statusPill: {
    readonly label: string;
    readonly tone: 'accent' | 'warm' | 'muted';
  };
  /** 紧邻状态轻标的精炼话数/语言副标（如 `共 24 话 · 简中`） */
  readonly countLangText: string;
  /** 作者 · 漫源 · 形态 单行元信息（如 `王小立 · 再漫画 · 条漫`） */
  readonly byline: string;
}

export function buildComicDetailHeroSummary(params: {
  readonly author?: string;
  readonly sourceName?: string;
  readonly modeLabel?: string;
  readonly languageLabel?: string | null;
  readonly totalChaptersCount: number;
  readonly statusFallbackLabel?: string;
  readonly isOnlineComic: boolean;
  readonly hasNoReadableChapters: boolean;
  readonly followed: boolean;
  readonly imported: boolean;
}): ComicDetailHeroSummary {
  let statusPill: ComicDetailHeroSummary['statusPill'];
  if (params.isOnlineComic) {
    if (params.hasNoReadableChapters) {
      statusPill = { label: '暂无可读章节', tone: 'muted' };
    } else if (params.followed) {
      statusPill = { label: '已追漫', tone: 'accent' };
    } else {
      statusPill = { label: '连载直读', tone: 'accent' };
    }
  } else if (params.imported) {
    statusPill = { label: '已在书架', tone: 'accent' };
  } else {
    statusPill = { label: '本地 CBZ', tone: 'warm' };
  }

  const countPart =
    params.totalChaptersCount > 0
      ? `共 ${params.totalChaptersCount} 话`
      : params.statusFallbackLabel?.trim() || '';
  const langPart = params.languageLabel?.trim() || '';
  const countLangText = [countPart, langPart].filter(Boolean).join(' · ');

  const bylineParts = [
    params.author?.trim(),
    params.sourceName?.trim(),
    params.modeLabel?.trim(),
  ].filter(Boolean);

  return {
    statusPill,
    countLangText,
    byline: bylineParts.join(' · '),
  };
}

export function resolveComicDetailPrimaryCta(params: {
  readonly isOnlineComic: boolean;
  readonly hasNoReadableChapters: boolean;
  readonly watchRecord?: {
    readonly chapterId?: string;
    readonly chapterIndex: number;
    readonly pageIndex: number;
  } | null;
  readonly addingToShelf?: boolean;
  readonly imported?: boolean;
}): { readonly label: string; readonly disabled: boolean } {
  if (params.isOnlineComic) {
    if (params.hasNoReadableChapters) {
      return { label: '暂无可读章节', disabled: true };
    }
    const rec = params.watchRecord;
    const hasProgress = Boolean(rec && (rec.chapterId?.trim() || rec.pageIndex > 0));
    if (hasProgress && rec) {
      return {
        label: `继续阅读 · 第 ${Math.max(0, rec.chapterIndex) + 1} 话`,
        disabled: false,
      };
    }
    return { label: '开始阅读', disabled: false };
  }
  if (params.addingToShelf) {
    return { label: '正在下载…', disabled: true };
  }
  return {
    label: params.imported ? '去阅读' : '开始阅读',
    disabled: false,
  };
}

export interface ComicDetailChapterCell {
  readonly chapter: ComicPreviewChapterItem;
  readonly canonicalIndex: number;
  readonly badge: string;
  readonly cleanTitle: string;
  readonly isActive: boolean;
}

/**
 * 将在线章节列表转换为 2 列真标题徽章项（自动剥离「09 一些节约」前重复数字，保留 canonicalIndex）。
 */
export function buildComicDetailChapterCells(params: {
  readonly chapters: readonly ComicPreviewChapterItem[];
  readonly order: 'asc' | 'desc';
  readonly activeChapterId?: string | null;
  readonly activeChapterIndex?: number | null;
}): ComicDetailChapterCell[] {
  const mapped = params.chapters.map((chapter, pos) => {
    const canonicalIndex = typeof chapter.index === 'number' ? chapter.index : pos;
    const parsed = parseChapterBadgeAndTitle(chapter, canonicalIndex);
    const isActive =
      (params.activeChapterId != null &&
        params.activeChapterId !== '' &&
        chapter.id === params.activeChapterId) ||
      (params.activeChapterIndex != null &&
        canonicalIndex === params.activeChapterIndex);
    return {
      chapter,
      canonicalIndex,
      badge: parsed.badge,
      cleanTitle: parsed.cleanTitle,
      isActive,
    };
  });
  return params.order === 'desc' ? mapped.reverse() : mapped;
}
